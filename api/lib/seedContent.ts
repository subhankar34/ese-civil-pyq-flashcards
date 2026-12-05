// Shared seeding logic for the Vercel deck, used by both the
// one-shot `api/seed.ts` endpoint and the `notesSeed` / `meSeed`
// actions. Everything here is idempotent: files/rows already present
// are skipped, never duplicated or overwritten.
//
// Content seeded (content only — stats always start at zero):
//   - the 16 notes PDFs -> Blob `notes/<filename>` + content table
//     `notes_pdfs` (catalogue from api/data/notes_pdfs.json, which is
//     a verbatim copy of recon/data/notes_pdfs.json)
//   - Made Easy Test-23 + Test-24 -> content tables `me_tests` +
//     `me_questions`, from server/src/data/test-23.json +
//     test-24.json (copied verbatim from the standalone re-attempt
//     extraction). ONLY the fields the source integration reads are
//     ever touched (number, question_text, options, correct_answer,
//     marked_answer, status); the extraction files also carry
//     solution text / portal statistics per question — those fields
//     are NEVER read here, so no solution or explanation reaches the
//     content tables, exactly as in the source.

import type { Store } from "./store.js";
import notesPdfsCatalogue from "../data/notes_pdfs.json" with { type: "json" };
import meTest23Raw from "../data/test-23.json" with { type: "json" };
import meTest24Raw from "../data/test-24.json" with { type: "json" };
import meAnalysisRaw from "../data/analysis.json" with { type: "json" };

export interface NotesPdfRow {
  id: number;
  subj: string;
  title: string;
  filename: string;
  pages: number;
  sizeBytes: number;
  blobKey: string;
}

export interface MeTestRow {
  id: number;
  slug: string;
  title: string;
  series: string;
  section: string;
  totalQuestions: number;
  durationMins: number;
  maxScore: number;
  validTill: string;
}

export interface MeQuestionRow {
  id: number;
  testId: number;
  number: number;
  questionText: string;
  optionsJson: string;
  correctAnswer: string;
  origMarked: string | null;
  origStatus: "Correct" | "Incorrect" | "Skipped";
}

/** The 16 notes-PDF catalogue rows (subj/title/pages from the source
 *  NOTES_DEFS; sizes from the recon export, verified byte-for-byte
 *  against the source files at copy time). */
export const NOTES_CATALOGUE: NotesPdfRow[] = (
  notesPdfsCatalogue as { id: number; subj: string; title: string; filename: string; pages: number; size_bytes: number; blob_key: string }[]
).map((r) => ({
  id: r.id,
  subj: r.subj,
  title: r.title,
  filename: r.filename,
  pages: r.pages,
  sizeBytes: r.size_bytes,
  blobKey: r.blob_key,
}));

type MeRawQuestion = {
  number: number;
  question_text: string;
  options: Record<string, string>;
  correct_answer: string;
  marked_answer: string | null;
  status: "Correct" | "Incorrect" | "Skipped";
};

type MeRawTest = {
  test: string;
  series: string;
  section: string;
  total_questions: number;
  questions: MeRawQuestion[];
  shared_instruction_q140_q150?: string;
};

const ME_TEST_DEFS: { slug: string; durationMins: number; maxScore: number; raw: MeRawTest }[] = [
  { slug: "test-23", durationMins: 120, maxScore: 200, raw: meTest23Raw as unknown as MeRawTest },
  { slug: "test-24", durationMins: 180, maxScore: 300, raw: meTest24Raw as unknown as MeRawTest },
];

const ME_VALID_TILL = (meAnalysisRaw as { valid_till: string }).valid_till;

/** Candidate locations for the bundled notes PDFs, first hit wins.
 *  On Vercel the `notes-pdfs/` directory must be included in the
 *  function bundle (vercel.json `functions.includeFiles`) or the seed
 *  reports every file as missing instead of failing silently. */
export async function findNotesPdfDir(): Promise<string | null> {
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const here = new URL(".", import.meta.url).pathname;
  const candidates = [
    process.env.NOTES_PDF_DIR ?? "",
    path.join(here, "..", "..", "notes-pdfs"),
    path.join(process.cwd(), "notes-pdfs"),
    path.join(process.cwd(), "src", "notes-pdfs"),
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      await fs.stat(path.join(dir, "01_BMC_M.pdf"));
      return dir;
    } catch {
      /* try the next candidate */
    }
  }
  return null;
}

/** Upload any of the 16 notes PDFs not yet in Blob and add their
 *  catalogue rows to the shared `notes_pdfs` content table. */
export async function seedNotesPdfs(
  store: Store,
  pdfDir: string | null,
): Promise<{ imported: number; total: number; missing: string[] }> {
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const rows = await store.getContent<NotesPdfRow[]>("notes_pdfs");
  const have = new Set(rows.map((r) => r.filename));
  const missing: string[] = [];
  let imported = 0;
  let nextId = rows.reduce((m, r) => Math.max(m, r.id), 0) + 1;
  const out: NotesPdfRow[] = [...rows];
  for (const def of NOTES_CATALOGUE) {
    if (have.has(def.filename)) continue;
    if (!pdfDir) {
      missing.push(def.filename);
      continue;
    }
    let bytes: Buffer;
    try {
      bytes = await fs.readFile(path.join(pdfDir, def.filename));
    } catch {
      missing.push(def.filename);
      continue;
    }
    // Skip the upload when the blob is already there (a previous
    // partial seed), but still record the catalogue row.
    if (!(await store.blobExists(`notes/${def.filename}`))) {
      await store.putBlob(`notes/${def.filename}`, bytes, "application/pdf");
    }
    out.push({
      id: nextId++,
      subj: def.subj,
      title: def.title,
      filename: def.filename,
      pages: def.pages,
      sizeBytes: bytes.length,
      blobKey: `notes/${def.filename}`,
    });
    imported++;
  }
  if (imported > 0) await store.putContent("notes_pdfs", out);
  return { imported, total: out.length, missing };
}

/** Seed the shared `me_tests` / `me_questions` content tables from
 *  the extraction JSONs. No-op when any test already exists. */
export async function seedMeContent(
  store: Store,
): Promise<{ seeded: boolean; questionCount: number }> {
  const tests = await store.getContent<MeTestRow[]>("me_tests");
  if (tests.length > 0) {
    const qs = await store.getContent<MeQuestionRow[]>("me_questions");
    return { seeded: false, questionCount: qs.length };
  }
  const testRows: MeTestRow[] = [];
  const questionRows: MeQuestionRow[] = [];
  let testId = 1;
  let qId = 1;
  let total = 0;
  for (const def of ME_TEST_DEFS) {
    const id = testId++;
    testRows.push({
      id,
      slug: def.slug,
      title: def.raw.test,
      series: def.raw.series,
      section: def.raw.section,
      totalQuestions: def.raw.total_questions,
      durationMins: def.durationMins,
      maxScore: def.maxScore,
      validTill: ME_VALID_TILL,
    });
    for (const q of def.raw.questions) {
      questionRows.push({
        id: qId++,
        testId: id,
        number: q.number,
        questionText:
          def.raw.shared_instruction_q140_q150 && q.number >= 140
            ? `${def.raw.shared_instruction_q140_q150}\n\n${q.question_text}`
            : q.question_text,
        optionsJson: JSON.stringify(q.options),
        correctAnswer: q.correct_answer,
        origMarked: q.marked_answer,
        origStatus: q.status,
      });
    }
    total += def.raw.questions.length;
  }
  await store.putContent("me_tests", testRows);
  await store.putContent("me_questions", questionRows);
  return { seeded: true, questionCount: total };
}
