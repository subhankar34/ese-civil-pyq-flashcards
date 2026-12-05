// One-shot seeding endpoint for the Vercel deck: POST /api/seed
//
// Run ONCE by the coordinator after deploy (no auth — it is only
// useful before the site has content, and every step below is
// idempotent). It:
//   1. uploads the 16 notes PDFs (from the bundled `notes-pdfs/`
//      directory) to Blob as `notes/<filename>`,
//   2. writes the shared content table `db/content/notes_pdfs.json`,
//   3. seeds the shared content tables `me_tests` / `me_questions`
//      from the extraction JSONs (questions and answers only —
//      solution fields are never read; see api/lib/seedContent.ts).
//
// Idempotent: files/rows already present are skipped, never
// duplicated. Stats are NOT seeded — per-visitor tables start empty.
//
// Response: { ok, imported, total, missing[], meSeeded, meQuestionCount }
//   `missing` lists any notes PDF that could not be found in the
//   bundle (check `vercel.json` functions.includeFiles for
//   `notes-pdfs/**` if everything is missing).
//
// To call (after deploy):
//   curl -X POST https://<deployment>/api/seed
// Locally (file store, for verification):
//   SEED_STORE_DIR=/tmp/ese-seed-test node --experimental-strip-types \
//     -e "import('./api/seed.ts').then(m => m.seedOnce())" — see
//   scripts/test-actions.mjs, which exercises the same path.

import { store as defaultStore } from "./lib/store.js";
import type { Store } from "./lib/store.js";
import { findNotesPdfDir, seedMeContent, seedNotesPdfs } from "./lib/seedContent.js";

export interface SeedResult {
  ok: boolean;
  imported: number;
  total: number;
  missing: string[];
  meSeeded: boolean;
  meQuestionCount: number;
}

export async function seedOnce(s: Store = defaultStore): Promise<SeedResult> {
  const pdfDir = await findNotesPdfDir();
  const notes = await seedNotesPdfs(s, pdfDir);
  const me = await seedMeContent(s);
  return {
    ok: true,
    imported: notes.imported,
    total: notes.total,
    missing: notes.missing,
    meSeeded: me.seeded,
    meQuestionCount: me.questionCount,
  };
}

export default async function handler(req: any, res: any): Promise<void> {
  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "Method not allowed" });
    return;
  }
  try {
    const result = await seedOnce();
    res.status(200).json(result);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    res.status(500).json({ ok: false, error: msg.replace(/\s+/g, " ").trim().slice(0, 300) });
  }
}
