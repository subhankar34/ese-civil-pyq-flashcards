// Deck data: fixed reference content for UPSC ESE Civil Paper-II Prelims
// 2017–2026, assembled from the user's notes set in the previous build and
// shipped in the bundle (cards.json / figures.json / isdata.json /
// notes-index.json under src/data). User progress is NOT here — it lives on
// the server (see server/src/actions.ts).

import cardsData from "../data/cards.json";
import figuresData from "../data/figures.json";
import isdataData from "../data/isdata.json";
import notesData from "../data/notes-index.json";
import { FIGURE_URLS } from "../assets/figures/index";

export type CardKind = "theory" | "pyq" | "uncovered" | "uploaded";

export interface Card {
  id: number;
  kind: CardKind;
  subj: string;
  subjName: string;
  title?: string;
  year?: number;
  q?: number;
  stem?: string;
  /** The question's four options (A–D), restored from the ESE PYQ practice
   *  set built from the same papers and the papers' own parsed text;
   *  present on all 1,500 question cards. The last 13 — whose options
   *  survive only as formula images in the scans — were read off the
   *  printed papers themselves (ESE Paper-II 2017–2026, Set A). */
  options?: string[];
  /** The question's own figure, cropped from the printed paper, for the
   *  few question cards whose stem says "as shown in the figure" — the
   *  figure the candidate saw in the exam hall. Present only where the
   *  printed figure has been extracted and verified (ESE 2019 Q32/Q33,
   *  ESE 2022 Q9); the remaining figure-referencing stems are listed in
   *  DATA-PLAN.md. */
  qfig?: FigureRef;
  theory: string;
  back: string;
  ans?: string | null;
  /** For kind "uploaded": whether the source row was a front/back
   *  flashcard or a heading section that behaves like a theory card. */
  uplKind?: "flash" | "theory";
  /** For kind "uploaded": the file this card came from. */
  sourceFile?: string;
  /** For kind "uploaded": URLs of pictures extracted from the source
   *  file that belong with the front / back of the card (e.g. an Anki
   *  note whose answer is a picture). */
  imgFront?: string[];
  imgBack?: string[];
}

/** Row shape returned by the getUploaded action. */
export interface UploadedRow {
  id: number;
  kind: "flash" | "theory";
  front: string;
  back: string;
  theory: string;
  subj: string;
  subjName: string;
  sourceFile: string;
  frontImgUrls: string[];
  backImgUrls: string[];
}

/** Client ids for uploaded cards start here, clear of core ids 0..1587,
 *  so server-saved marks keyed by card id never collide. */
export const UPLOAD_ID_BASE = 100000;

export function uploadedToCard(r: UploadedRow): Card {
  const id = UPLOAD_ID_BASE + r.id;
  const imgFront = r.frontImgUrls.length ? r.frontImgUrls : undefined;
  const imgBack = r.backImgUrls.length ? r.backImgUrls : undefined;
  if (r.kind === "theory") {
    return {
      id, kind: "uploaded", uplKind: "theory",
      subj: r.subj, subjName: r.subjName,
      title: r.front, theory: r.theory, back: r.back,
      sourceFile: r.sourceFile, imgFront, imgBack,
    };
  }
  return {
    id, kind: "uploaded", uplKind: "flash",
    subj: r.subj, subjName: r.subjName,
    stem: r.front, theory: "", back: r.back,
    sourceFile: r.sourceFile, imgFront, imgBack,
  };
}

export interface FigureRef {
  f: string;
  c: string;
}

/** Key-data entry tuples, exactly as compiled from the notes. */
export type KdFormula = [string, string?, string?];
export type KdData = [string, string?, string?];
export type KdCode = [string, string?, string?];
export interface KeyData {
  f?: KdFormula[];
  d?: KdData[];
  c?: KdCode[];
}

export interface NoteSection {
  f: string;
  k: string;
  h: string;
  t: string;
}

export const ALL = (cardsData as { cards: Card[] }).cards;
export const SUBJ_ORDER = (cardsData as { subjOrder: string[] }).subjOrder;
export const FIGURES = figuresData as unknown as Record<string, FigureRef[]>;
export const ISDATA = isdataData as unknown as Record<string, KeyData>;
export const NOTES_INDEX = notesData as unknown as NoteSection[];

export const CARD_BY_ID: Record<number, Card> = {};
for (const c of ALL) CARD_BY_ID[c.id] = c;

export const SUBJ_LIST = SUBJ_ORDER.filter((k) => k !== "Unclassified");

/** Subject key → display name, for every key in SUBJ_ORDER (including
 *  "Unclassified"). Names come from the deck itself, so a re-tagged
 *  card always shows the same name its new subject uses elsewhere. */
export const SUBJ_NAMES: Record<string, string> = {};
for (const c of ALL) if (!SUBJ_NAMES[c.subj]) SUBJ_NAMES[c.subj] = c.subjName;

/** Apply the user's own subject tags (card id → subject key, from
 *  server progress) over the bundled deck. Cards without a tag pass
 *  through untouched (same object); a tagged card is a copy whose
 *  subj / subjName are the user's corrected subject, so every surface
 *  that groups or filters by subject — the Questions tab, the cover's
 *  per-subject progress, the daywise planner — follows the correction. */
export function applyTags(cards: Card[], tags: Record<string, string>): Card[] {
  if (Object.keys(tags).length === 0) return cards;
  return cards.map((c) => {
    const t = tags[String(c.id)];
    if (!t || t === c.subj) return c;
    return { ...c, subj: t, subjName: SUBJ_NAMES[t] ?? t };
  });
}
/** One colour per subject — a spectrum, not a single family (the
 *  user asked the site not to keep a monotonous colour), softened
 *  2026-11-21 at "too much colourized… make it more subtle": the
 *  sixteen hues stay distinct on the cover's segmented bar and
 *  per-subject progress bars, but each is a dusty, mid-tone version
 *  of itself instead of a fully saturated one. */
export const SUBJ_COLORS = [
  "#8B7BC7", "#5FA383", "#C98A5E", "#9AB86A", "#6E9BC2", "#C47A92",
  "#A98A5F", "#5FA39B", "#9A7BC2", "#C29A5B", "#6E8FC2", "#8AA85E",
  "#BC7A9E", "#5F9BB0", "#7E6EB8", "#B8A24A",
];

export const SUBJ_TOTALS: Record<string, { total: number; name: string }> = {};
for (const c of ALL) {
  const t = SUBJ_TOTALS[c.subj] ?? (SUBJ_TOTALS[c.subj] = { total: 0, name: c.subjName });
  t.total++;
}

export const TOTAL_THEORY = ALL.filter((c) => c.kind === "theory").length;
export const TOTAL_PYQ = ALL.filter((c) => c.kind === "pyq").length;
export const TOTAL_UNCOVERED = ALL.filter((c) => c.kind === "uncovered").length;

export function figureUrl(file: string): string {
  return FIGURE_URLS[file] ?? "";
}

/** Deterministic shuffle, same generator the previous build used. */
export function shuffled<T>(arr: readonly T[], seed: number): T[] {
  const a = arr.slice();
  let s = seed * 9301 + 49297;
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const tmp = a[i] as T;
    a[i] = a[j] as T;
    a[j] = tmp;
  }
  return a;
}

export function todayStr(): string {
  const d = new Date();
  const p = (n: number) => (n < 10 ? "0" : "") + n;
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}

export function fmtNum(n: number): string {
  return n.toLocaleString("en-IN");
}
