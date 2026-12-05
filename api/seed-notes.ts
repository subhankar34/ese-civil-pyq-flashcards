// Chunked notes-PDF seeding endpoint for the Vercel deck:
// POST /api/seed-notes
//
// The 16 notes PDFs (~25.6 MB) are NOT bundled in the deployment, so
// /api/seed cannot read them from the function bundle. Instead the
// coordinator uploads each PDF in 512 KiB base64 slices and this
// endpoint assembles it in Blob storage, then records the catalogue row.
//
// Chunks are staged as Blob objects (`tmp/seed-<stageId>/part-<index>`)
// rather than /tmp, because consecutive serverless invocations may land
// on different instances. Request bodies stay well under Vercel's
// 4.5 MB function limit.
//
//   Chunk:    { stageId, index, dataBase64 }
//             stageId /^[A-Za-z0-9-]{16,64}$/, index 0..63,
//             dataBase64 <= 1,500,000 chars
//             -> { ok: true }
//   Finalize: { stageId, filename, parts }
//             filename must be one of the 16 known notes PDFs; parts 1..64
//             -> { ok: true, filename, sizeBytes, total }
//             Assembles parts 0..parts-1, verifies the byte count
//             against the catalogue, PUTs to Blob `notes/<filename>`,
//             deletes the staged parts, and upserts the catalogue row in
//             db/content/notes_pdfs.json. Idempotent: a filename already
//             in the catalogue is skipped (blob kept as-is).
//
// No auth — run once by the coordinator after deploy.

import { store as defaultStore } from "./lib/store.ts";
import type { Store } from "./lib/store.ts";
import { NOTES_CATALOGUE } from "./lib/seedContent.ts";
import type { NotesPdfRow } from "./lib/seedContent.ts";

const STAGE_ID_RE = /^[A-Za-z0-9-]{16,64}$/;
const MAX_CHUNK_CHARS = 1_500_000;
const MAX_PARTS = 64;

type CatalogueRow = NotesPdfRow;

const CATALOGUE = NOTES_CATALOGUE;

function partKey(stageId: string, index: number): string {
  return `tmp/seed-${stageId}/part-${index}`;
}

function readBody(req: any): any {
  if (req.body != null) {
    if (typeof req.body === "string") return JSON.parse(req.body);
    return req.body;
  }
  return {};
}

async function handleChunk(s: Store, body: any): Promise<{ ok: boolean; error?: string }> {
  const stageId = body?.stageId;
  const index = body?.index;
  const dataBase64 = body?.dataBase64;
  if (typeof stageId !== "string" || !STAGE_ID_RE.test(stageId)) {
    return { ok: false, error: "Invalid stageId" };
  }
  if (!Number.isInteger(index) || index < 0 || index >= MAX_PARTS) {
    return { ok: false, error: "Invalid index" };
  }
  if (typeof dataBase64 !== "string" || dataBase64.length === 0 || dataBase64.length > MAX_CHUNK_CHARS) {
    return { ok: false, error: "Invalid dataBase64" };
  }
  let bytes: Buffer;
  try {
    bytes = Buffer.from(dataBase64, "base64");
  } catch {
    return { ok: false, error: "dataBase64 is not valid base64" };
  }
  if (bytes.length === 0 || bytes.length > 512 * 1024 + 1024) {
    return { ok: false, error: "Chunk size out of range" };
  }
  await s.putBlob(partKey(stageId, index), bytes, "application/octet-stream");
  return { ok: true };
}

async function handleFinalize(
  s: Store,
  body: any,
): Promise<{ ok: boolean; filename?: string; sizeBytes?: number; total?: number; error?: string }> {
  const stageId = body?.stageId;
  const filename = body?.filename;
  const parts = body?.parts;
  if (typeof stageId !== "string" || !STAGE_ID_RE.test(stageId)) {
    return { ok: false, error: "Invalid stageId" };
  }
  if (typeof filename !== "string") {
    return { ok: false, error: "Invalid filename" };
  }
  if (!Number.isInteger(parts) || parts < 1 || parts > MAX_PARTS) {
    return { ok: false, error: "Invalid parts" };
  }
  const def = CATALOGUE.find((d) => d.filename === filename);
  if (!def) {
    return { ok: false, error: "Unknown notes PDF filename" };
  }
  const rows = await s.getContent<CatalogueRow[]>("notes_pdfs");
  if (rows.some((r) => r.filename === filename)) {
    // Already seeded — clean up any staged parts and report success.
    for (let i = 0; i < parts; i++) {
      await s.deleteBlob(partKey(stageId, i)).catch(() => undefined);
    }
    return { ok: true, filename, sizeBytes: def.sizeBytes, total: rows.length };
  }
  const chunks: Buffer[] = [];
  for (let i = 0; i < parts; i++) {
    if (!(await s.blobExists(partKey(stageId, i)))) {
      return { ok: false, error: `Missing staged part ${i}` };
    }
    const url = await s.getBlobUrl(partKey(stageId, i));
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) {
      return { ok: false, error: `Missing staged part ${i}` };
    }
    chunks.push(Buffer.from(await res.arrayBuffer()));
  }
  const bytes = Buffer.concat(chunks);
  if (bytes.length !== def.sizeBytes) {
    return {
      ok: false,
      error: `Size mismatch: got ${bytes.length} bytes, expected ${def.sizeBytes}`,
    };
  }
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
    return { ok: false, error: "Assembled bytes are not a PDF" };
  }
  await s.putBlob(`notes/${filename}`, bytes, "application/pdf");
  for (let i = 0; i < parts; i++) {
    await s.deleteBlob(partKey(stageId, i)).catch(() => undefined);
  }
  const nextId = rows.reduce((m, r) => Math.max(m, r.id), 0) + 1;
  const out: CatalogueRow[] = [
    ...rows,
    {
      id: nextId,
      subj: def.subj,
      title: def.title,
      filename: def.filename,
      pages: def.pages,
      sizeBytes: bytes.length,
      blobKey: `notes/${filename}`,
    },
  ];
  await s.putContent("notes_pdfs", out);
  return { ok: true, filename, sizeBytes: bytes.length, total: out.length };
}

export default async function handler(req: any, res: any): Promise<void> {
  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "Method not allowed" });
    return;
  }
  try {
    const body = readBody(req);
    if (typeof body?.filename === "string") {
      const result = await handleFinalize(defaultStore, body);
      res.status(result.ok ? 200 : 400).json(result);
      return;
    }
    const result = await handleChunk(defaultStore, body);
    res.status(result.ok ? 200 : 400).json(result);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    res.status(500).json({ ok: false, error: msg.replace(/\s+/g, " ").trim().slice(0, 300) });
  }
}
