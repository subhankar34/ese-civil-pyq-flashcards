// Data layer for the Vercel ESE Civil flashcards deck.
//
// Blob-backed JSON tables (see BUILD_SPEC.md "Data layer").
//
//   Per-visitor state:  db/v/<visitorId>/<table>.json
//   Shared content:    db/content/{notes_pdfs,me_tests,me_questions}.json
//   File blobs:        notes/<filename>  (the 16 notes PDFs)
//                      upl-media/<stageId>/<file>  (pictures from uploads)
//
// All storage access in the API goes through this module only.
//
// ---------------------------------------------------------------------------
// TURSO / POSTGRES SWAP PATH
// ---------------------------------------------------------------------------
// If the user later provides a Turso URL/token (or Vercel Postgres), swap
// the data layer by replacing ONLY this module: keep the exported `Store`
// interface (`getTable` / `putTable` / `getContent` / `putContent` /
// `putBlob` / `getBlobUrl` / `deleteBlob` / `blobExists`) and the table
// names/shapes below, and re-implement the backend against the SQL store
// (one row per table, or one row per record — the callers only ever read
// or write a whole table at a time, so a single JSON column per table is
// the smallest faithful port). Nothing in `api/actions.ts` or
// `api/seed.ts` may import `@vercel/blob`, `fs`, or any SQL client
// directly; they only ever talk to a `Store`.
// ---------------------------------------------------------------------------
//
// Concurrency caveat (by design, same as the source deck's SQLite
// single-writer assumption): every write is read-modify-write of one
// JSON object. Two concurrent requests for the same visitor can race and
// the later write wins. In practice the client serialises its mutations
// through React Query, and the only counter-style actions
// (`recordRandom`, `recordLeave`, attempt events inside `setMark`) are
// documented as NOT idempotent — if the server commits a write whose
// response never reaches the device, an offline-queue replay can
// double-count it (see `client/src/lib/offline.ts` in the source deck).
// That caveat is preserved here, not fixed: do not "fix" it by making
// those actions idempotent, or the daily meter / accuracy tracker will
// under-count re-attempts.
//
// SEQUENTIAL-write hazard, found live 2026-12-05, PARTIALLY mitigated
// below. Vercel Blob overwrites are eventually consistent — after a
// `put` to an existing key, a `head`+fetch read can keep returning the
// PREVIOUS version for several seconds (observed: >5 s, repeatedly), and
// different reads can see different versions (the visible content can
// even REGRESS: one probe's submit read saw 3/5 answers while a re-read
// 15 s later saw 4/5). A read-modify-write that runs while the previous
// write is still invisible therefore bases its write on a stale snapshot
// and silently drops the intervening rows. Live probes proved it: 5 Made
// Easy answers saved 5 s apart, 2 of the 5 selections permanently lost
// pre-fix (submit read 3/5; still 3/5 on re-read 30 s later). The
// write-verify poll in `writeJson` improves this (same probe: 4/5 in
// three consecutive runs) but does NOT fix it — the poll only proves the
// write is visible on the edge it read, while the NEXT action's read can
// hit a different edge that still serves the old version (in all three
// post-fix probes the 2nd save's row was the one lost). The durable fix
// is to stop doing whole-table read-modify-write over Blob overwrites:
// per-row blob keys for the hot tables, or the Turso/Postgres swap this
// module already documents. Until then: a visitor answering one Made
// Easy question every ~30–60 s is very likely fine; a fast user (a few
// seconds per question, normal in a timed test) can silently lose
// answers and get a wrong score, and Study marks share the exposure.
//
// Blob reads use `cache: 'no-store'` (no stale CDN reads after a write)
// and `put` uses `addRandomSuffix: false, allowOverwrite: true,
// cacheControlMaxAge: 0` so a table key always holds the latest value.

export type VisitorTable =
  | "card_marks"
  | "theory_read"
  | "daily_activity"
  | "attempt_outcomes"
  | "attempt_events"
  | "daily_marks"
  | "card_tags"
  | "leave_events"
  | "progress_meta"
  | "doubt_messages"
  | "uploaded_cards"
  | "uploaded_notes"
  | "me_attempts"
  | "me_attempt_answers";

export type ContentTable = "notes_pdfs" | "me_tests" | "me_questions";

/** The 17 tables from the source schema (recon/data/schema.sql), as
 *  plain JSON. Keyed objects mirror the source table's primary key;
 *  arrays mirror append-only / auto-increment tables. `uploaded_cards`
 *  stores `frontImgs`/`backImgs` as native string arrays here (the
 *  source stored them as JSON-encoded strings in a TEXT column). */
export const TABLE_DEFAULTS: Record<VisitorTable, unknown> = {
  // Record<cardId, "got" | "shaky"> — all-time marks.
  card_marks: {},
  // number[] — theory card ids whose theory was opened.
  theory_read: [],
  // Record<day, { day, theoryIds, questionIds, randAnswered, randCorrect }>
  daily_activity: {},
  // { day, cardId, correct: 0|1 }[] — latest verdict per (day, card).
  attempt_outcomes: [],
  // { id, day, kind: "pyq"|"random", correct: 0|1 }[] — every attempt.
  attempt_events: [],
  // { day, cardId, mark }[] — today's layer of marks.
  daily_marks: [],
  // Record<cardId, subjKey> — user-corrected subjects.
  card_tags: {},
  // { id, day, atMs }[] — one row per registered leave.
  leave_events: [],
  // Record<key, string> — KV prefs (theme_pref, rand_a, plan_start, ...).
  // All values are strings, exactly as in the source `progress_meta`.
  progress_meta: {},
  // { id, role: "u"|"a", text?, html? }[] — capped at the last 40.
  doubt_messages: [],
  // Uploaded cards (see uploads.ts for the row shape).
  uploaded_cards: [],
  // { id, sourceFile, subj, heading, body }[] — uploaded notes sections.
  uploaded_notes: [],
  // Made Easy attempts (per visitor; tests/questions are shared content).
  me_attempts: [],
  // { id, attemptId, questionId, selected, markedReview, timeSpentSecs }[]
  me_attempt_answers: [],
};

export const CONTENT_DEFAULTS: Record<ContentTable, unknown> = {
  notes_pdfs: [],
  me_tests: [],
  me_questions: [],
};

/** Low-level backend. `readJson` returns `null` when the key does not
 *  exist yet. `putBlob` returns the public URL of the stored blob. */
export interface StoreBackend {
  readJson(key: string): Promise<unknown | null>;
  writeJson(key: string, value: unknown): Promise<void>;
  putBlob(key: string, data: Uint8Array, contentType: string): Promise<string>;
  getBlobUrl(key: string): Promise<string>;
  deleteBlob(key: string): Promise<void>;
  blobExists(key: string): Promise<boolean>;
}

export interface Store extends StoreBackend {
  getTable<T>(visitorId: string, table: VisitorTable): Promise<T>;
  putTable(visitorId: string, table: VisitorTable, value: unknown): Promise<void>;
  getContent<T>(name: ContentTable): Promise<T>;
  putContent(name: ContentTable, value: unknown): Promise<void>;
}

function tableKey(visitorId: string, table: VisitorTable): string {
  return `db/v/${visitorId}/${table}.json`;
}

function contentKey(name: ContentTable): string {
  return `db/content/${name}.json`;
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function makeStore(backend: StoreBackend): Store {
  return {
    ...backend,
    async getTable<T>(visitorId: string, table: VisitorTable): Promise<T> {
      const raw = await backend.readJson(tableKey(visitorId, table));
      if (raw == null) return clone(TABLE_DEFAULTS[table]) as T;
      return raw as T;
    },
    async putTable(visitorId: string, table: VisitorTable, value: unknown): Promise<void> {
      await backend.writeJson(tableKey(visitorId, table), value);
    },
    async getContent<T>(name: ContentTable): Promise<T> {
      const raw = await backend.readJson(contentKey(name));
      if (raw == null) return clone(CONTENT_DEFAULTS[name]) as T;
      return raw as T;
    },
    async putContent(name: ContentTable, value: unknown): Promise<void> {
      await backend.writeJson(contentKey(name), value);
    },
  };
}

/** The production backend: Vercel Blob (`BLOB_READ_WRITE_TOKEN`, auto-
 *  created on the project). `@vercel/blob` is imported lazily so this
 *  module can still load in environments without the package (local
 *  tests use `createFileStore` instead). */
export function createBlobStore(): Store {
  const backend: StoreBackend = {
    async readJson(key: string): Promise<unknown | null> {
      const { head } = await import("@vercel/blob");
      let url: string;
      try {
        const meta = await head(key);
        url = meta.url;
      } catch {
        return null;
      }
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) return null;
      return (await res.json()) as unknown;
    },
    async writeJson(key: string, value: unknown): Promise<void> {
      const { put } = await import("@vercel/blob");
      await put(key, JSON.stringify(value), {
        access: "public",
        addRandomSuffix: false,
        allowOverwrite: true,
        cacheControlMaxAge: 0,
        contentType: "application/json",
      });
      // Write-verify: Blob overwrites are eventually consistent, so a
      // read issued right after this put can still return the previous
      // version for seconds. The next read-modify-write would then base
      // its write on a stale snapshot and silently drop this write's
      // rows (proved live: 2 of 5 Made Easy answers lost at 5 s gaps).
      // Poll the same read path until the fresh value is visible (or
      // the budget expires). This IMPROVES sequential-write safety
      // (same probe: 4/5 instead of 3/5) but does not guarantee it —
      // reads can hit a different edge that still serves the old
      // version, so a later read can still regress. Bounded at 5 s so
      // the action stays well inside the function timeout; the common
      // case converges on the first poll (~100 ms). See the header
      // comment for the durable fix (per-row keys or a SQL store).
      const want = JSON.stringify(value);
      const deadline = Date.now() + 5000;
      for (;;) {
        const seen = await backend.readJson(key);
        if (seen !== null && JSON.stringify(seen) === want) return;
        if (Date.now() >= deadline) return;
        await new Promise((r) => setTimeout(r, 400));
      }
    },
    async putBlob(key: string, data: Uint8Array, contentType: string): Promise<string> {
      const { put } = await import("@vercel/blob");
      const blob = await put(key, data, {
        access: "public",
        addRandomSuffix: false,
        allowOverwrite: true,
        cacheControlMaxAge: 0,
        contentType,
      });
      return blob.url;
    },
    async getBlobUrl(key: string): Promise<string> {
      const { head } = await import("@vercel/blob");
      const meta = await head(key);
      return meta.url;
    },
    async deleteBlob(key: string): Promise<void> {
      const { del } = await import("@vercel/blob");
      await del(key);
    },
    async blobExists(key: string): Promise<boolean> {
      const { head } = await import("@vercel/blob");
      try {
        await head(key);
        return true;
      } catch {
        return false;
      }
    },
  };
  return makeStore(backend);
}

/** Local / test backend: the same key layout on disk. Table JSON lives
 *  at `<root>/<key>`; file blobs at `<root>/<key>` as raw bytes.
 *  `getBlobUrl` returns a `file://` URL (tests only assert shape, not
 *  reachability). Never used in production. */
export function createFileStore(root: string): Store {
  const backend: StoreBackend = {
    async readJson(key: string): Promise<unknown | null> {
      const fs = await import("node:fs/promises");
      const path = await import("node:path");
      try {
        const text = await fs.readFile(path.join(root, key), "utf8");
        return JSON.parse(text) as unknown;
      } catch {
        return null;
      }
    },
    async writeJson(key: string, value: unknown): Promise<void> {
      const fs = await import("node:fs/promises");
      const path = await import("node:path");
      const file = path.join(root, key);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, JSON.stringify(value), "utf8");
    },
    async putBlob(key: string, data: Uint8Array, contentType: string): Promise<string> {
      void contentType;
      const fs = await import("node:fs/promises");
      const path = await import("node:path");
      const file = path.join(root, key);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, data);
      return `file://${file}`;
    },
    async getBlobUrl(key: string): Promise<string> {
      const path = await import("node:path");
      return `file://${path.join(root, key)}`;
    },
    async deleteBlob(key: string): Promise<void> {
      const fs = await import("node:fs/promises");
      const path = await import("node:path");
      await fs.rm(path.join(root, key), { force: true });
    },
    async blobExists(key: string): Promise<boolean> {
      const fs = await import("node:fs/promises");
      const path = await import("node:path");
      try {
        await fs.stat(path.join(root, key));
        return true;
      } catch {
        return false;
      }
    },
  };
  return makeStore(backend);
}

/** Visitor ids are unguessable UUIDs minted by the client (or by the
 *  server when the header is missing). Accept only the safe alphabet
 *  so a visitor id can never escape its `db/v/<id>/` namespace. */
export function isSafeVisitorId(id: string): boolean {
  return /^[A-Za-z0-9-]{1,128}$/.test(id);
}

/** The production store singleton (Blob-backed). */
export const store: Store = createBlobStore();
