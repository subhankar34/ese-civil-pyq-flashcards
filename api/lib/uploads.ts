// Upload parsing for the Vercel deck — a JS-only port of the source
// deck's upload rules (server/src/actions.ts §uploads + the Python
// .apkg extractor in server/src/privileged.ts:167-470).
//
// Formats: CSV/TSV, TXT/MD (parsed in-process, rules copied verbatim
// from the source), PDF (text via pdfjs-dist), Anki .apkg (ZIP via
// fflate + SQLite collection via node:sqlite + zstd via fzstd +
// protobuf media map, ported field-for-field from the Python script).
//
// Limits (same as source): 10 MB / 2,000 cards per file.
// Staging: large .apkg/.pdf uploads arrive in 512 KiB slices
// (≤64 parts) written to the serverless /tmp area
// (`/tmp/ese-stage-<stageId>/part-<i>` + `media/`), exactly like the
// source host flow — /tmp is per-instance and ephemeral on Vercel, so
// a staged upload must be parsed by the same warm instance that
// received its chunks (the client sends chunks and parses back to back;
// a cold start between staging and parsing returns "parts never
// arrived", and the client retries the upload). Pictures extracted
// from a staged .apkg live in the staging media dir until
// addUploadedCards stores them as blobs (`upl-media/<stageId>/<file>`).

import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_UPLOAD_CARDS = 2000;
export const CHUNK_BYTES = 512 * 1024;
export const MAX_STAGE_PARTS = 64;

export const STAGE_ID_RE = /^[A-Za-z0-9-]{16,64}$/;

export interface ParsedCard {
  kind: "flash" | "theory";
  front: string;
  back: string;
  theory: string;
  subj: string;
  subjName: string;
  frontImgs?: string[];
  backImgs?: string[];
}

export interface ParsedNote {
  heading: string;
  body: string;
  subj: string;
}

export interface ParseOutcome {
  cards: ParsedCard[];
  notes: ParsedNote[];
  skipped: number;
  note: string;
  total?: number;
}

export interface ApkgNote {
  fields: string[];
  tags: string[];
}

export interface ApkgMediaItem {
  name: string;
  file: string;
  contentType: string;
  size: number;
}

export interface ApkgResult {
  ok: boolean;
  deckName?: string;
  notes?: ApkgNote[];
  media?: ApkgMediaItem[];
  mediaMissing?: number;
  error?: string;
}

/** Short, single-line reason from a caught error, safe to show the user. */
export function errReason(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.replace(/\s+/g, " ").trim().slice(0, 160);
}

const SUBJECTS: { key: string; name: string }[] = [
  { key: "BMC", name: "Building Materials & Construction" },
  { key: "SOM", name: "Strength of Materials" },
  { key: "Structural", name: "Structural Analysis" },
  { key: "Steel", name: "Steel Structures" },
  { key: "RCC", name: "RCC & Prestressed Concrete" },
  { key: "CPM", name: "Construction Planning & Management" },
  { key: "Fluid", name: "Fluid Mechanics" },
  { key: "OCF", name: "Open Channel Flow" },
  { key: "Hydrology", name: "Hydrology" },
  { key: "Irrigation", name: "Irrigation Engineering" },
  { key: "Environment", name: "Environmental Engineering" },
  { key: "Soil", name: "Soil Mechanics & Foundations" },
  { key: "Survey", name: "Surveying" },
  { key: "Highway", name: "Highway Engineering" },
  { key: "Railway", name: "Railway, Airport & Tunnels" },
  { key: "Construction", name: "Construction Equipments" },
];

/** Match a free-text subject/tag value to one of the 16 subjects. */
export function matchSubject(raw: string): { key: string; name: string } | null {
  const v = raw.trim().toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ");
  if (!v) return null;
  for (const s of SUBJECTS) {
    if (v === s.key.toLowerCase() || v === s.name.toLowerCase()) return s;
  }
  for (const s of SUBJECTS) {
    const name = s.name.toLowerCase();
    if (v.length >= 4 && name.includes(v)) return s;
    if (name.length >= 4 && v.includes(name)) return s;
  }
  return null;
}

/** Flatten Anki's stored HTML field content to the plain text it shows. */
export function ankiText(s: string): string {
  let t = s;
  if (/<(br|div|p|b|i|u|span|font|img)\b/i.test(t) || /&(?:nbsp|amp|lt|gt|quot|#39);/.test(t)) {
    t = t
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li)>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&amp;/gi, "&");
  }
  return t.replace(/\r\n?/g, "\n").trim();
}

/** Split a cloze-deletion field into a front (deletions blanked, hints
 *  kept) and a back (deletions filled with the hidden text). Returns null
 *  when the field holds no cloze markup. */
export function clozeParts(text: string): { front: string; back: string } | null {
  if (!/\{\{c\d+::/.test(text)) return null;
  const front = text.replace(
    /\{\{c\d+::([^}:]*)(?:::([^}]*))?\}\}/g,
    (_m: string, _ans: string, hint?: string) => (hint ? `[${hint}]` : "[…]"),
  );
  const back = text.replace(/\{\{c\d+::([^}:]*)(?:::[^}]*)?\}\}/g, "$1");
  return { front, back };
}

function parseDelimited(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQ = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i] as string;
    if (inQ) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQ = false;
      } else cell += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === delim) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
    } else if (ch !== "\r") cell += ch;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

export function parseCsvLike(text: string, filename: string): ParseOutcome {
  const delim = filename.toLowerCase().endsWith(".tsv") ? "\t" : text.includes("\t") ? "\t" : ",";
  const rows = parseDelimited(text, delim).filter(
    (r) => !(r.length === 1 && (r[0] ?? "").trim().startsWith("#")),
  );
  // A final newline leaves one all-empty trailing row — not a skipped row.
  while (rows.length && (rows[rows.length - 1] as string[]).every((c) => !c.trim())) rows.pop();
  const cards: ParsedCard[] = [];
  let skipped = 0;
  let start = 0;
  let frontIdx = 0;
  let backIdx = 1;
  let subjIdx = -1;
  const first = rows[0];
  if (first && first.length >= 2) {
    const norm = first.map((c) => c.trim().toLowerCase());
    const fi = norm.findIndex((c) => ["front", "question", "term", "word", "prompt"].includes(c));
    const bi = norm.findIndex((c) => ["back", "answer", "definition", "meaning", "response"].includes(c));
    const si = norm.findIndex((c) => ["subject", "tag", "tags", "deck", "category", "topic"].includes(c));
    if (fi >= 0 && bi >= 0) {
      frontIdx = fi;
      backIdx = bi;
      subjIdx = si;
      start = 1;
    }
  }
  for (let i = start; i < rows.length; i++) {
    const r = rows[i] as string[];
    const front = ankiText(r[frontIdx] ?? "");
    const back = ankiText(r[backIdx] ?? "");
    if (!front && !back) {
      skipped++;
      continue;
    }
    if (!front || !back) {
      skipped++;
      continue;
    }
    let subj = "Uploaded";
    let subjName = "Uploaded";
    const subjCell = subjIdx >= 0 ? (r[subjIdx] ?? "") : r.length > 2 ? (r[2] ?? "") : "";
    if (subjCell.trim()) {
      const m = matchSubject(subjCell);
      if (m) {
        subj = m.key;
        subjName = m.name;
      }
    }
    cards.push({ kind: "flash", front, back, theory: "", subj, subjName });
    if (cards.length >= MAX_UPLOAD_CARDS) break;
  }
  return { cards, notes: [], skipped, note: "" };
}

const HEADING_RE = /^#{1,6}\s+(.+?)\s*#*\s*$/;

export function sectionsFromText(text: string): { heading: string; body: string }[] {
  const lines = text.replace(/\f/g, "\n").split("\n");
  const sections: { heading: string; body: string[] }[] = [];
  let cur: { heading: string; body: string[] } | null = null;
  const push = () => {
    if (cur) sections.push(cur);
  };
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] as string).trim();
    const next = (lines[i + 1] ?? "").trim();
    let heading: string | null = null;
    const md = HEADING_RE.exec(lines[i] as string);
    if (md && md[1]) heading = md[1].trim();
    else if (line.length >= 3 && line.length <= 72 && next.length >= 3 && /^[=\-]{3,}$/.test(next)) {
      heading = line;
      i++;
    }
    if (heading) {
      push();
      cur = { heading, body: [] };
    } else if (cur) cur.body.push(lines[i] as string);
    else if (line) {
      cur = { heading: "", body: [lines[i] as string] };
    }
  }
  push();
  return sections
    .map((s) => ({ heading: s.heading, body: s.body.join("\n").replace(/\n{3,}/g, "\n\n").trim() }))
    .filter((s) => s.body.length > 0 || s.heading.length > 0);
}

export function parseTextLike(text: string, filename: string): ParseOutcome {
  const sections = sectionsFromText(text);
  const hasHeadings = sections.some((s) => s.heading.length > 0);
  const cards: ParsedCard[] = [];
  const notes: ParsedNote[] = [];
  let skipped = 0;
  if (hasHeadings) {
    for (const s of sections) {
      if (!s.heading || !s.body) {
        if (s.body) {
          cards.push({ kind: "theory", front: filename.replace(/\.[^.]+$/, ""), back: "", theory: s.body.slice(0, 20000), subj: "Uploaded", subjName: "Uploaded" });
          notes.push({ heading: filename, body: s.body.slice(0, 8000), subj: "Uploaded" });
        } else skipped++;
        continue;
      }
      cards.push({ kind: "theory", front: s.heading, back: "", theory: s.body.slice(0, 20000), subj: "Uploaded", subjName: "Uploaded" });
      notes.push({ heading: s.heading, body: s.body.slice(0, 8000), subj: "Uploaded" });
      if (cards.length >= MAX_UPLOAD_CARDS) break;
    }
    return { cards, notes, skipped, note: "" };
  }
  // No headings: blank-line blocks. A block with 2+ lines is front + back;
  // single-line blocks pair up (line 1 front, line 2 back).
  const blocks = text
    .replace(/\f/g, "\n")
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter((b) => b.length > 0);
  let pendingFront: string | null = null;
  for (const b of blocks) {
    const blines = b.split("\n").map((x) => x.trim()).filter(Boolean);
    if (blines.length >= 2) {
      if (pendingFront != null) {
        skipped++;
        pendingFront = null;
      }
      cards.push({
        kind: "flash",
        front: blines[0] as string,
        back: blines.slice(1).join("\n"),
        theory: "",
        subj: "Uploaded",
        subjName: "Uploaded",
      });
    } else if (blines.length === 1) {
      if (pendingFront == null) pendingFront = blines[0] as string;
      else {
        cards.push({ kind: "flash", front: pendingFront, back: blines[0] as string, theory: "", subj: "Uploaded", subjName: "Uploaded" });
        pendingFront = null;
      }
    }
    if (cards.length >= MAX_UPLOAD_CARDS) break;
  }
  if (pendingFront != null) skipped++;
  return { cards, notes, skipped, note: "" };
}

export function parsePdfText(text: string, filename: string): ParseOutcome {
  const base = filename.replace(/\.[^.]+$/, "");
  let sections = sectionsFromText(text);
  const headed = sections.filter((s) => s.heading.length > 0);
  if (headed.length < 2) {
    // No usable headings: chunk the text at paragraph boundaries so each
    // theory card stays readable; the first short line titles the chunk.
    const paras = text
      .replace(/\f/g, "\n")
      .split(/\n\s*\n/)
      .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
      .filter((p) => p.length > 0);
    sections = [];
    let chunk: string[] = [];
    let chunkLen = 0;
    const flush = () => {
      if (!chunk.length) return;
      const body = chunk.join("\n\n");
      const firstLine = (chunk[0] as string).split(/(?<=[.!?])\s/)[0] ?? "";
      const heading = firstLine.length >= 8 && firstLine.length <= 80 ? firstLine : `${base} — part ${sections.length + 1}`;
      sections.push({ heading, body });
      chunk = [];
      chunkLen = 0;
    };
    for (const p of paras) {
      chunk.push(p);
      chunkLen += p.length;
      if (chunkLen >= 2200) flush();
    }
    flush();
  }
  const cards: ParsedCard[] = [];
  const notes: ParsedNote[] = [];
  let skipped = 0;
  for (const s of sections) {
    if (!s.body) {
      skipped++;
      continue;
    }
    cards.push({
      kind: "theory",
      front: s.heading || base,
      back: "",
      theory: s.body.slice(0, 20000),
      subj: "Uploaded",
      subjName: "Uploaded",
    });
    notes.push({ heading: s.heading || base, body: s.body.slice(0, 8000), subj: "Uploaded" });
    if (cards.length >= MAX_UPLOAD_CARDS) break;
  }
  return { cards, notes, skipped, note: "" };
}

const IMG_SRC_RE = /<img[^>]*?src\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;

/** Picture file names referenced by one raw Anki field, in order. */
export function imgSrcs(field: string): string[] {
  const out: string[] = [];
  IMG_SRC_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = IMG_SRC_RE.exec(field))) {
    let src = (m[1] ?? m[2] ?? m[3] ?? "").trim().replace(/^["']|["']$/g, "");
    src = src.split("/").pop() ?? "";
    try {
      src = decodeURIComponent(src);
    } catch {
      /* keep the raw name */
    }
    src = src.replace(/&amp;/g, "&");
    if (src && !out.includes(src)) out.push(src);
  }
  return out;
}

/** Turns extracted Anki notes into cards. The front is the first field
 *  that has text or a picture (some note types lead with an empty or
 *  media-only field); the back is the remaining fields. A cloze note's
 *  back is the same sentence with the deletions filled in, plus any
 *  extra fields (e.g. Back Extra). When mediaFileByName is given (the
 *  staged path), pictures referenced by a field travel with the side
 *  they appear on, and a side with a picture counts as content — a
 *  picture-only answer is a valid card. */
export function apkgToCards(
  notes: ApkgNote[],
  deckName: string,
  mediaFileByName?: Map<string, string>,
): { cards: ParsedCard[]; skipped: number } {
  const cards: ParsedCard[] = [];
  let skipped = 0;
  for (const n of notes) {
    const texts = n.fields.map((f) => ankiText(f));
    const imgs = n.fields.map((f) =>
      mediaFileByName
        ? imgSrcs(f)
            .map((s) => mediaFileByName.get(s))
            .filter((x): x is string => !!x)
        : [],
    );
    const firstIdx = texts.findIndex((t, i) => t.length > 0 || (imgs[i]?.length ?? 0) > 0);
    let front = "";
    let back = "";
    let frontImgs: string[] = [];
    let backImgs: string[] = [];
    if (firstIdx >= 0) {
      const firstText = texts[firstIdx] as string;
      frontImgs = imgs[firstIdx] ?? [];
      const restText = texts.slice(firstIdx + 1).filter((t) => t.length > 0);
      const restImgs = imgs.slice(firstIdx + 1).flat();
      const cz = clozeParts(firstText);
      if (cz) {
        front = cz.front;
        back = [cz.back, ...restText].join("\n");
        backImgs = restImgs;
      } else {
        front = firstText;
        back = restText.join("\n");
        backImgs = restImgs;
      }
    }
    if ((!front && frontImgs.length === 0) || (!back && backImgs.length === 0)) {
      skipped++;
      continue;
    }
    let subj = "Uploaded";
    let subjName = deckName || "Uploaded";
    for (const t of n.tags) {
      const mm = matchSubject(t.replace(/_/g, " "));
      if (mm) {
        subj = mm.key;
        subjName = mm.name;
        break;
      }
    }
    const card: ParsedCard = { kind: "flash", front, back, theory: "", subj, subjName };
    if (frontImgs.length) card.frontImgs = frontImgs;
    if (backImgs.length) card.backImgs = backImgs;
    cards.push(card);
    if (cards.length >= MAX_UPLOAD_CARDS) break;
  }
  return { cards, skipped };
}

/** JSON string array of blob keys stored on an uploaded_cards row. */
export function parseBlobKeys(s: string | string[]): string[] {
  if (Array.isArray(s)) return s.filter((x): x is string => typeof x === "string");
  try {
    const v: unknown = JSON.parse(s);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function sniffContentType(buf: Uint8Array): string {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  )
    return "image/png";
  const head = Buffer.from(buf.subarray(0, 12)).toString("latin1");
  if (head.startsWith("GIF8")) return "image/gif";
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "image/webp";
  if (head.startsWith("BM")) return "image/bmp";
  return "application/octet-stream";
}

function sniffImage(data: Uint8Array, name: string): string | null {
  const ct = sniffContentType(data);
  if (ct !== "application/octet-stream") return ct;
  const low = name.toLowerCase();
  if (low.endsWith(".jpg") || low.endsWith(".jpeg")) return "image/jpeg";
  if (low.endsWith(".png")) return "image/png";
  if (low.endsWith(".gif")) return "image/gif";
  if (low.endsWith(".webp")) return "image/webp";
  return null;
}

/* ================= PDF text (pdfjs-dist) ================= */

/** Extract plain text from PDF bytes with pdfjs-dist (server-side).
 *  Page text items are joined with their line breaks preserved as far
 *  as pdf.js reports them; pages are separated by a form feed, which
 *  `sectionsFromText` treats as a line break. Scanned-image PDFs with
 *  no text layer yield an error, as in the source (`pdftotext`). */
export async function extractPdfTextBytes(bytes: Uint8Array): Promise<{ ok: boolean; text?: string; error?: string }> {
  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    // pdf.js rejects Node Buffers here — it wants a plain Uint8Array.
    const data =
      bytes.constructor === Uint8Array ? bytes : new Uint8Array(bytes);
    // `disableWorker` is honoured at runtime by pdf.js 5.x but is not
    // in its shipped DocumentInitParameters type — hence the cast.
    const doc = await pdfjs.getDocument({ data, disableWorker: true } as any).promise;
    const parts: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      let line = "";
      for (const item of tc.items as { str?: string; hasEOL?: boolean }[]) {
        if (!item.str) continue;
        line += item.str + (item.hasEOL ? "\n" : " ");
      }
      parts.push(line.trim());
    }
    const text = parts.join("\n\f\n");
    if (!text.trim()) {
      return { ok: false, error: "No extractable text in this PDF — it looks like scanned images without a text layer." };
    }
    return { ok: true, text };
  } catch (e) {
    return { ok: false, error: `Could not extract text from this PDF (${errReason(e)}).` };
  }
}

/* ================= .apkg extraction (JS port of privileged.ts) ================= */

const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd];

function isZstd(data: Uint8Array): boolean {
  return data.length >= 4 && ZSTD_MAGIC.every((b, i) => data[i] === b);
}

async function zstdDecompress(data: Uint8Array): Promise<Uint8Array> {
  const { decompress } = await import("fzstd");
  const out = decompress(data);
  if (out.length === 0 || out.length > 512 * 1024 * 1024) {
    throw new Error(`unexpected decompressed size ${out.length}`);
  }
  return out;
}

type ProtoField = [number, number | Uint8Array];

function parseProtoFields(buf: Uint8Array): ProtoField[] {
  const out: ProtoField[] = [];
  let i = 0;
  const readVarint = (): number => {
    let v = 0;
    let shift = 0;
    for (;;) {
      if (i >= buf.length) throw new Error("truncated protobuf varint");
      const b = buf[i] as number;
      i++;
      v |= (b & 0x7f) << shift;
      shift += 7;
      if (!(b & 0x80)) break;
    }
    return v;
  };
  while (i < buf.length) {
    const key = readVarint();
    const fn = key >> 3;
    const wt = key & 7;
    if (wt === 0) {
      out.push([fn, readVarint()]);
    } else if (wt === 2) {
      const ln = readVarint();
      out.push([fn, buf.slice(i, i + ln)]);
      i += ln;
    } else if (wt === 5) {
      out.push([fn, buf.slice(i, i + 4)]);
      i += 4;
    } else if (wt === 1) {
      out.push([fn, buf.slice(i, i + 8)]);
      i += 8;
    } else {
      throw new Error("bad protobuf wire type");
    }
  }
  return out;
}

interface ZipEntries {
  [name: string]: Uint8Array;
}

async function unzipApkg(bytes: Uint8Array): Promise<ZipEntries> {
  const { unzipSync } = await import("fflate");
  return unzipSync(bytes) as ZipEntries;
}

async function entryBytes(entries: ZipEntries, entry: string): Promise<Uint8Array> {
  const data = entries[entry];
  if (!data) throw new Error(`missing zip entry ${entry}`);
  if (isZstd(data)) return zstdDecompress(data);
  return data;
}

/** Read the notes out of a decompressed (or plain) SQLite collection.
 *  `node:sqlite` (Node 22.5+, stable in the Vercel Node 26 runtime)
 *  opens a file path, so the bytes go through a temp file that is
 *  always removed afterwards. Reads read-only; never writes. */
async function readCollection(data: Uint8Array): Promise<{ deckName: string; notes: ApkgNote[] }> {
  const fs = await import("node:fs/promises");
  const { DatabaseSync } = await import("node:sqlite");
  const tmpPath = join(tmpdir(), `ese-apkg-${randomUUID()}.anki21`);
  await fs.writeFile(tmpPath, data);
  try {
    const db = new DatabaseSync(tmpPath, { readOnly: true });
    try {
      let deckName = "";
      try {
        const row = db.prepare("SELECT decks FROM col LIMIT 1").get() as { decks?: string } | undefined;
        if (row?.decks) {
          const decks = JSON.parse(row.decks) as Record<string, { name?: string }>;
          const names = Object.values(decks)
            .map((d) => d?.name ?? "")
            .filter((n) => n && n !== "Default");
          if (names.length) deckName = names[0] as string;
        }
      } catch {
        deckName = "";
      }
      if (!deckName) {
        // Schema-18 collections keep decks in their own table.
        try {
          const rows = db.prepare("SELECT name FROM decks ORDER BY id").all() as { name?: string }[];
          for (const r of rows) {
            const nm = (r.name ?? "").replace(/\x1f/g, "::");
            if (nm && nm !== "Default") {
              deckName = nm;
              break;
            }
          }
        } catch {
          deckName = "";
        }
      }
      const notes: ApkgNote[] = [];
      const rows = db.prepare("SELECT tags, flds FROM notes ORDER BY id").all() as { tags?: string; flds?: string }[];
      for (const r of rows) {
        notes.push({
          fields: (r.flds ?? "").split("\x1f"),
          tags: (r.tags ?? "").split(" ").filter(Boolean),
        });
        if (notes.length >= 5000) break;
      }
      return { deckName, notes };
    } finally {
      db.close();
    }
  } finally {
    await fs.rm(tmpPath, { force: true }).catch(() => undefined);
  }
}

/** {media filename: zip entry name}. Legacy packages carry a JSON
 *  "media" file ({entry: filename}); current packages carry a
 *  zstd-compressed protobuf whose entries line up with the numbered
 *  zip entries in order — each protobuf entry states the file's size
 *  and SHA-1, and a mapping is only trusted when both check out
 *  against the actual (decompressed) entry bytes. */
async function mediaEntryMap(entries: ZipEntries, names: string[]): Promise<Map<string, string>> {
  const mapping = new Map<string, string>();
  if (!names.includes("media")) return mapping;
  let raw: Uint8Array;
  try {
    raw = entries["media"] as Uint8Array;
    if (isZstd(raw)) raw = await zstdDecompress(raw);
  } catch {
    return mapping;
  }
  if (raw[0] === 0x7b) {
    // "{" — legacy JSON media map.
    try {
      const m = JSON.parse(Buffer.from(raw).toString("utf8")) as Record<string, unknown>;
      for (const [entry, fname] of Object.entries(m)) {
        if (typeof fname === "string" && fname) mapping.set(fname, String(entry));
      }
      return mapping;
    } catch {
      return mapping;
    }
  }
  try {
    let idx = 0;
    for (const [fn, v] of parseProtoFields(raw)) {
      if (fn !== 1 || !(v instanceof Uint8Array)) continue;
      const ef = new Map<number, number | Uint8Array>();
      for (const [f2, v2] of parseProtoFields(v)) {
        if (!ef.has(f2)) ef.set(f2, v2);
      }
      const nameB = ef.get(1);
      const entry = String(idx);
      idx++;
      if (!(nameB instanceof Uint8Array)) continue;
      const fname = Buffer.from(nameB).toString("utf8");
      let data: Uint8Array;
      try {
        data = await entryBytes(entries, entry);
      } catch {
        continue;
      }
      const sizeV = ef.get(2);
      if (typeof sizeV === "number" && sizeV !== data.length) continue;
      const shaB = ef.get(3);
      if (shaB instanceof Uint8Array && shaB.length === 20) {
        const digest = createHash("sha1").update(data).digest();
        if (!digest.equals(Buffer.from(shaB))) continue;
      }
      mapping.set(fname, entry);
    }
  } catch {
    return new Map();
  }
  return mapping;
}

function referencedImages(notes: ApkgNote[]): string[] {
  const refs: string[] = [];
  const seen = new Set<string>();
  for (const n of notes) {
    for (const f of n.fields) {
      for (const src of imgSrcs(f)) {
        if (src && !seen.has(src)) {
          seen.add(src);
          refs.push(src);
        }
      }
    }
  }
  return refs;
}

/** Extract the pictures the notes reference into `mediaDir` and report
 *  the manifest; pictures that cannot be resolved, verified or typed
 *  are counted as missing, never guessed. */
async function extractMedia(
  entries: ZipEntries,
  names: string[],
  notes: ApkgNote[],
  mediaDir: string,
): Promise<{ media: ApkgMediaItem[]; mediaMissing: number }> {
  const fs = await import("node:fs/promises");
  const refs = referencedImages(notes);
  if (!refs.length) return { media: [], mediaMissing: 0 };
  const mapping = await mediaEntryMap(entries, names);
  await fs.mkdir(mediaDir, { recursive: true });
  const found: ApkgMediaItem[] = [];
  let missing = 0;
  let total = 0;
  for (let j = 0; j < refs.length; j++) {
    const ref = refs[j] as string;
    let entry = mapping.get(ref);
    if (entry == null && names.includes(ref)) entry = ref;
    if (entry == null) {
      missing++;
      continue;
    }
    let data: Uint8Array;
    try {
      data = await entryBytes(entries, entry);
    } catch {
      missing++;
      continue;
    }
    if (data.length > 6 * 1024 * 1024 || total + data.length > 24 * 1024 * 1024) {
      missing++;
      continue;
    }
    const ct = sniffImage(data, ref);
    if (!ct) {
      missing++;
      continue;
    }
    const safe = ref.replace(/[^A-Za-z0-9._-]+/g, "_") || `img${j}`;
    const fname = `${j}-${safe}`;
    await fs.writeFile(join(mediaDir, fname), data);
    total += data.length;
    found.push({ name: ref, file: fname, contentType: ct, size: data.length });
  }
  return { media: found, mediaMissing: missing };
}

/** Extract an .apkg package. When `mediaDir` is given, the pictures
 *  the notes reference are also extracted there (staged path). */
export async function extractApkg(
  bytes: Uint8Array,
  opts?: { mediaDir?: string },
): Promise<ApkgResult> {
  let entries: ZipEntries;
  try {
    entries = await unzipApkg(bytes);
  } catch {
    return { ok: false, error: "This file is not a valid .apkg (Anki package) file." };
  }
  const names = Object.keys(entries);
  // Prefer the candidate that actually yields notes: a package can
  // carry more than one collection file, and the current-format one
  // (anki21b) is authoritative when present.
  const cands: { name: string; compressed: boolean }[] = [];
  if (names.includes("collection.anki21b")) cands.push({ name: "collection.anki21b", compressed: true });
  if (names.includes("collection.anki21")) cands.push({ name: "collection.anki21", compressed: false });
  if (names.includes("collection.anki2")) cands.push({ name: "collection.anki2", compressed: false });
  if (!cands.length) {
    return { ok: false, error: "No Anki collection database inside this .apkg file." };
  }
  let best: { deckName: string; notes: ApkgNote[] } | null = null;
  let lastError: unknown = null;
  for (const cand of cands) {
    try {
      let data = entries[cand.name] as Uint8Array;
      if (cand.compressed) data = await zstdDecompress(data);
      const got = await readCollection(data);
      if (!best || got.notes.length > best.notes.length) best = got;
      if (got.notes.length) break;
    } catch (e) {
      lastError = e;
    }
  }
  if (!best) {
    return { ok: false, error: `Could not read the Anki database: ${errReason(lastError)}` };
  }
  const out: ApkgResult = { ok: true, deckName: best.deckName, notes: best.notes };
  if (opts?.mediaDir) {
    try {
      const { media, mediaMissing } = await extractMedia(entries, names, best.notes, opts.mediaDir);
      out.media = media;
      out.mediaMissing = mediaMissing;
    } catch {
      out.media = [];
      out.mediaMissing = 0;
    }
  }
  return out;
}

/* ================= staged uploads (/tmp) ================= */

export function stageDir(stageId: string): string | null {
  if (!STAGE_ID_RE.test(stageId)) return null;
  return join(tmpdir(), `ese-stage-${stageId}`);
}

export async function stageChunk(
  stageId: string,
  index: number,
  data: Uint8Array,
): Promise<{ ok: boolean; error?: string }> {
  const dir = stageDir(stageId);
  if (!dir) return { ok: false, error: "That upload session id is not valid." };
  const fs = await import("node:fs/promises");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(join(dir, `part-${index}`), data);
  return { ok: true };
}

/** Assemble the staged slices (0..parts-1) into one buffer. Throws
 *  when any part is missing. */
export async function assembleStaged(stageId: string, parts: number): Promise<Uint8Array> {
  const fs = await import("node:fs/promises");
  const dir = stageDir(stageId);
  if (!dir) throw new Error("That upload session id is not valid.");
  const chunks: Buffer[] = [];
  for (let i = 0; i < parts; i++) {
    chunks.push(await fs.readFile(join(dir, `part-${i}`)));
  }
  return Buffer.concat(chunks);
}

export async function discardStaged(stageId: string): Promise<void> {
  const fs = await import("node:fs/promises");
  const dir = stageDir(stageId);
  if (dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
}

/** Read one staged media file (for addUploadedCards). Returns null
 *  when the file is not in the staging area. */
export async function readStagedMedia(
  stageId: string,
  file: string,
): Promise<{ data: Uint8Array; contentType: string } | null> {
  if (!/^[A-Za-z0-9._-]+$/.test(file) || file.includes("..")) return null;
  const fs = await import("node:fs/promises");
  const dir = stageDir(stageId);
  if (!dir) return null;
  try {
    const buf = await fs.readFile(join(dir, "media", file));
    return { data: buf, contentType: sniffContentType(buf) };
  } catch {
    return null;
  }
}
