// "Full notes" for a theory card: the complete text of the notes
// sections the card is drawn from, so nothing the notes say on the
// card's topic is left out of the card. The card itself carries only a
// condensed summary; the full notes text already lives in the bundle
// (NOTES_INDEX, the same index the doubt assistant searches) but was
// never shown on the card.
//
// Matching is by the card's own citations, never by guessing: the
// (Notes: …) references in its theory/back text and the source refs on
// its key-data items name a chapter (and often a subsection) of the
// notes file for the card's subject — every subject maps to exactly
// one notes file. Where a citation narrows to subsections of a
// chapter whose headings carry subsections, only those subsections
// are attached; where it names just a chapter (or narrowing matches
// nothing), the whole cited chapter is attached. A card with no
// parseable citation gets no Full notes block rather than a
// best-guess attachment.

import { ISDATA, NOTES_INDEX, type Card, type NoteSection } from "./deck";
import { esc, formatMath } from "./mathfmt";

/* subject key -> its single notes file */
const SUBJ_FILE: Record<string, string> = {};
for (const s of NOTES_INDEX) if (!SUBJ_FILE[s.k]) SUBJ_FILE[s.k] = s.f;

interface Cite {
  ch: number;
  letter: string | null;
  titles: string[];
}

function normTitle(s: string): string {
  return s
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function parseCitation(raw: string, out: Cite[]) {
  const s = raw.trim().replace(/^notes\s+/i, "");
  if (!s) return;
  let ch: number | null = null;
  let letter: string | null = null;
  let rest = "";
  const sec = /Sec\.\s*(\d+)\s*(?:\(([a-z])\)|([a-z])\b)?\s*(.*)$/.exec(s);
  if (sec) {
    ch = Number(sec[1]);
    letter = sec[2] ?? sec[3] ?? null;
    rest = (sec[4] ?? "").trim();
  } else {
    // "FILE, N. x) Title" style (key-data refs): drop the file segment.
    const parts = s.split(",").map((x) => x.trim());
    if (parts.length > 1 && (/^\d{2}\s/.test(parts[0] ?? "") || /_M$/.test(parts[0] ?? ""))) parts.shift();
    const m = /^(\d+)\.\s*(?:([a-z])\)\s*)?(.*)$/.exec(parts.join(", "));
    if (!m) return;
    ch = Number(m[1]);
    letter = m[2] ?? null;
    rest = (m[3] ?? "").trim();
  }
  const titles: string[] = [];
  for (const frag of rest.split(",").map((x) => x.trim()).filter(Boolean)) {
    // a fragment may itself carry the subsection letter: "b) Runway design"
    const lm = /^([a-z])\)\s*(.*)$/.exec(frag);
    if (lm) {
      if (!letter) letter = lm[1] ?? null;
      if (lm[2]) titles.push(lm[2]);
    } else {
      titles.push(frag);
    }
  }
  out.push({ ch, letter, titles });
}

function cardCitations(c: Card): Cite[] {
  const raws: string[] = [];
  const blob = `${c.theory ?? ""}\n${c.back ?? ""}`;
  const re = /\(Notes:?\s+([^)]*)\)|\[Notes:?\s+([^\]]*)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(blob))) {
    const inner = m[1] ?? m[2] ?? "";
    for (const piece of inner.split(";")) raws.push(piece);
  }
  const kd = ISDATA[c.id];
  if (kd) {
    for (const grp of ["f", "d"] as const) {
      for (const it of kd[grp] ?? []) if (it[2]) raws.push(it[2]);
    }
  }
  const out: Cite[] = [];
  for (const r of raws) parseCitation(r, out);
  return out;
}

function chapterOf(h: string): number | null {
  const m = /^(\d+)\./.exec(h);
  return m ? Number(m[1]) : null;
}
function chapterTitleOf(h: string): string {
  return h.split("›")[0]?.trim() ?? h;
}
function subLetterOf(h: string): string | null {
  const m = /›\s*([a-z])\)/.exec(h);
  return m?.[1] ?? null;
}
function subTitleOf(h: string): string | null {
  const i = h.indexOf("›");
  if (i === -1) return null;
  return h.slice(i + 1).replace(/^\s*[a-z]\)\s*/, "").trim();
}

export interface FullNotes {
  sections: NoteSection[];
  chapters: string[];
}

const cache = new Map<number, FullNotes | null>();

export function fullNotesFor(c: Card): FullNotes | null {
  if (c.kind !== "theory") return null;
  const hit = cache.get(c.id);
  if (hit !== undefined) return hit;
  const result = computeFullNotes(c);
  cache.set(c.id, result);
  return result;
}

function computeFullNotes(c: Card): FullNotes | null {
  const file = SUBJ_FILE[c.subj];
  if (!file) return null;
  const cites = cardCitations(c);
  if (!cites.length) return null;
  const pool = NOTES_INDEX.filter((s) => s.f === file);

  // cited chapters, with their narrowed letters / subtopic titles
  const byCh = new Map<number, { letters: Set<string>; titles: Set<string> }>();
  for (const ct of cites) {
    let e = byCh.get(ct.ch);
    if (!e) {
      e = { letters: new Set(), titles: new Set() };
      byCh.set(ct.ch, e);
    }
    if (ct.letter) e.letters.add(ct.letter);
    for (const t of ct.titles) {
      const n = normTitle(t);
      if (n) e.titles.add(n);
    }
  }

  const picked = new Set<NoteSection>();
  for (const [ch, e] of byCh) {
    // A notes file can hold two books whose chapter numbers restart
    // (Environment: water and sewage both number from 1), so a chapter
    // is a (number, title) unit; when the citation names the chapter
    // title, only the unit(s) with that title are meant.
    const units = new Map<string, NoteSection[]>();
    for (const s of pool) {
      if (chapterOf(s.h) !== ch) continue;
      const key = chapterTitleOf(s.h);
      const arr = units.get(key) ?? [];
      arr.push(s);
      units.set(key, arr);
    }
    if (!units.size) continue;
    let unitList = [...units.values()];
    if (e.titles.size && unitList.length > 1) {
      const titled = unitList.filter((secs) => {
        const nct = normTitle(chapterTitleOf(secs[0]?.h ?? ""));
        for (const t of e.titles) if (t === nct || (t.length >= 4 && nct.includes(t))) return true;
        return false;
      });
      if (titled.length) unitList = titled;
    }
    for (const chapterSecs of unitList) {
      let chosen = chapterSecs;
      if (e.letters.size || e.titles.size) {
        const chTitle = normTitle(chapterTitleOf(chapterSecs[0]?.h ?? ""));
        const narrowed = chapterSecs.filter((s) => {
          const letter = subLetterOf(s.h);
          if (letter && e.letters.has(letter)) return true;
          const st = subTitleOf(s.h);
          if (st) {
            const nst = normTitle(st);
            for (const t of e.titles) {
              if (t === chTitle) continue;
              if (nst === t || (t.length >= 4 && nst.includes(t)) || (nst.length >= 4 && t.includes(nst)))
                return true;
            }
          }
          return false;
        });
        if (narrowed.length) chosen = narrowed;
      }
      for (const s of chosen) picked.add(s);
    }
  }
  if (!picked.size) {
    // No cited chapter exists in the index (the Railway & Airport
    // index flattens its whole file into one chapter): fall back to
    // the cited subsection titles themselves, matched against the
    // file's section headings.
    const frags = new Set<string>();
    for (const e of byCh.values())
      for (const t of e.titles) if (t.length >= 6) frags.add(t);
    if (frags.size) {
      for (const s of pool) {
        const st = subTitleOf(s.h);
        if (!st) continue;
        const nst = normTitle(st);
        for (const t of frags) {
          if (nst === t || nst.includes(t) || t.includes(nst)) {
            picked.add(s);
            break;
          }
        }
      }
    }
  }
  if (!picked.size) return null;

  // notes order, exact-duplicate sections dropped
  const seen = new Set<string>();
  const sections: NoteSection[] = [];
  const chapters: string[] = [];
  for (const s of pool) {
    if (!picked.has(s)) continue;
    const key = s.h + "\n" + s.t;
    if (seen.has(key)) continue;
    seen.add(key);
    sections.push(s);
    const ct = chapterTitleOf(s.h);
    if (!chapters.includes(ct)) chapters.push(ct);
  }
  return { sections, chapters };
}

function sectionBodyHTML(t: string): string {
  const parts = t
    .split("•")
    .map((x) => x.trim())
    .filter(Boolean);
  if (parts.length <= 1) return '<p class="fnlead">' + formatMath(t) + "</p>";
  const [lead, ...bullets] = parts;
  let h = lead ? '<p class="fnlead">' + formatMath(lead) + "</p>" : "";
  h += '<ul class="fnlist">';
  for (const b of bullets) h += "<li>" + formatMath(b) + "</li>";
  return h + "</ul>";
}

/** The Full notes block for the theory stage: a collapsed-by-default
 *  details element (the mark buttons stay reachable) whose summary
 *  names the chapters and section count it holds. */
export function notesHTML(c: Card): string {
  const fn = fullNotesFor(c);
  if (!fn) return "";
  let body = "";
  let lastH = "";
  for (const s of fn.sections) {
    if (s.h !== lastH) {
      body += '<h5 class="fnhead">' + esc(s.h) + "</h5>";
      lastH = s.h;
    }
    body += sectionBodyHTML(s.t);
  }
  const n = fn.sections.length;
  return (
    '<div class="keydata fullnotes"><details class="fndet">' +
    '<summary class="fnsum"><span class="fnsum-t">Full notes</span>' +
    '<span class="fnsum-s">Everything the notes say for this card — ' +
    n +
    (n === 1 ? " section" : " sections") +
    " · " +
    esc(fn.chapters.join(" · ")) +
    " · tap to open</span></summary>" +
    '<div class="fnbody">' +
    body +
    "</div></details></div>"
  );
}
