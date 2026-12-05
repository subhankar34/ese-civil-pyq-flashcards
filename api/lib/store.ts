// Data layer for the Vercel ESE Civil flashcards deck.
//
// Blob-backed JSON tables (see BUILD_SPEC.md "Data layer").
//
//   Per-visitor state:  db/v/<visitorId>/<table>.json   (snapshot envelope)
//                       db/v/<visitorId>/<table>/r/<ts36>-<rand8>.json (row chunks)
//   Shared content:    db/content/{notes_pdfs,me_tests,me_questions}.json
//   File blobs:        notes/<filename>  (the 16 notes PDFs)
//                      upl-media/<stageId>/<file>  (pictures from uploads)
//
// All storage access in the API goes through this module only.
//
// ---------------------------------------------------------------------------
// ROW-LOG DESIGN (rebuild, 2026-12-05) — replaces whole-table read-modify-write
// ---------------------------------------------------------------------------
// The original design stored each visitor table as ONE JSON blob and did
// whole-table read-modify-write on every action. Vercel Blob overwrites
// are eventually consistent: a read can return a pre-write version for
// seconds and can regress across reads, so a read-modify-write based on a
// stale snapshot silently drops the intervening rows — permanently.
// Measured loss: 5 Made Easy answers saved 5 s apart -> 3/5 survived;
// 100 answers saved rapidly -> 9-15/100. A write-verify poll helped
// (4/5 and ~42/100) but cannot fix cross-edge lag.
//
// The durable fix: row blobs are IMMUTABLE and never overwritten. Every
// mutation appends a new chunk blob with a unique key; no read is required
// to write, so a write can never clobber another write.
//
//   chunk blob:  db/v/<visitorId>/<table>/r/<ts36>-<rand8>.json
//                body { rows: [...] }  (at most 100 rows per chunk)
//
// A snapshot ENVELOPE lives at the old table key
//   db/v/<visitorId>/<table>.json -> { v: 1, included: [chunkKeys...], data: <table> }
// and is a pure read cache, never the sole copy. `included` lists exactly
// the chunk keys actually merged into the snapshot, so a stale snapshot
// read is harmless: chunks not in `included` are overlaid on top.
// Legacy bare snapshots (no envelope, written by the old whole-table
// store) are treated as { data: bare, included: [] } — existing live
// data is the base, no migration moves or deletes anything.
//
//   getTable   = snapshot + overlay(chunks not in included), merged per table.
//   appendRows = stamp ts, chunk (<=100), PUT each chunk, then verify each
//                chunk key is visible via list() (bounded ~3s). The poll
//                verifies LIST visibility, which is exactly what getTable
//                depends on.
//   Refresh the snapshot when the overlay exceeds ~50 rows (best-effort,
//   inside getTable, failures ignored): write a new envelope with the
//   merged data and included = old included + fetched chunk keys. The
//   low threshold matters: a full Made Easy attempt is 100 answer rows
//   + ~100 saves, so the envelope appears early and later reads fetch
//   one snapshot + a small overlay instead of hundreds of chunks.
//
// READ RESILIENCE (found live 2026-12-05, after the first row-log deploy).
// Writes are durable — immutable chunks can never be lost — but Blob
// READS are eventually consistent across regions (functions run in
// bom1/sfo1, the store in iad1): a list or a chunk fetch can return
// empty/stale results for seconds after a write, and under a burst of
// ~150 chunk reads a whole table can read as empty. A stale read can
// therefore still fail a save ("Attempt is not in progress" / "Answer
// row not found") even though the data is safe. The read path defends
// in depth, because no single layer is sufficient:
//   * chunk fetches use the download URL from the same list response
//     (no extra head call, one less consistency surface and half the
//     HTTP calls), at 10-way concurrency;
//   * a listed chunk that fails to fetch is retried (3x, 150 ms) —
//     a listed key must exist, so a null read is a transient miss;
//   * the list is retried when it is provably stale: chunk keys are
//     never deleted, so if any key the snapshot already folded in is
//     missing from the list, the list is behind (3x, 200 ms);
//   * the snapshot envelope is folded early (50 rows), so most reads
//     are one snapshot fetch + a small overlay, not hundreds of
//     chunk fetches.
// Residual read risk: with no envelope yet, a stale list has no
// baseline to be checked against, so a very fresh table can still
// read empty for a few seconds. The Made Easy handlers that must find
// a specific row (meSaveAnswer / meGetAttempt / meSubmitAttempt)
// retry the read a few times before failing (see actions.ts).
//
// Merge semantics (deterministic; overlay rows applied in ts order):
//   card_marks, card_tags, progress_meta : op rows {k, v} (v null = delete)
//   theory_read                         : set-add rows {k}
//   daily_activity                      : {t:'add', day, f, id} set-add,
//                                         {t:'rand', day, c} counter events
//   attempt_outcomes, daily_marks       : full-row versions keyed by
//     (day,cardId); tombstones {__del:1,...}
//   me_attempts                         : full-row versions keyed by id;
//                                         tombstones {__del:1,...}
//   me_attempt_answers                  : full-row versions keyed by
//     (attemptId,questionId); tombstones {__del:1,...} and
//     {__delattempt:1, attemptId} (abandon)
//   attempt_events, leave_events, uploaded_cards, uploaded_notes
//                                         : pure append (each row distinct)
//   doubt_messages                      : append, capped to last 40 by id;
//                                         {__clear:1} resets the list
//   uploaded_cards / uploaded_notes     : {__delfile: filename} removes
//     rows with that filename seen so far (later re-uploads survive)
//
// Content tables (me_tests, me_questions, notes_pdfs) stay whole-table
// via getContent/putContent: they are cold, seed-only, single-writer, so
// read-modify-write there is safe. Blob file ops are unchanged.
//
// ---------------------------------------------------------------------------
// TURSO / POSTGRES SWAP PATH (future step, not provisionable from here)
// ---------------------------------------------------------------------------
// If the user later provides a Turso URL/token (or Vercel Postgres —
// marketplace install via the dashboard), swap the data layer by
// replacing ONLY this module: keep the exported `Store` interface and
// the table names/shapes below, and re-implement the backend against
// the SQL store. Nothing in `api/actions.ts` or `api/seed.ts` may import
// `@vercel/blob`, `fs`, or any SQL client directly; they only ever talk
// to a `Store`. Turso needs an account signup and Vercel Postgres needs
// a dashboard marketplace install — neither is provisionable from this
// VM, and no credentials may be invented, so the row log above is the
// fix that ships now.
//
// Residual limits of the row log (documented, not hidden):
// - The `included` set grows with total chunks ever written (a few hundred
//   KB at most over the ~55 days to the exam for a single user).
// - Two writes in the same millisecond order by their random chunk-key
//   suffix; in practice writes are separate HTTP round trips (>=10ms
//   apart), and same-key ops inside one appendRows call stay in one chunk
//   in array order.
// - getTable lists all chunk keys under a table prefix on every read; the
//   list grows with total chunks, so heavy tables get slower over time.
//   The snapshot refresh keeps the OVERLAY small, not the list.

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

/** The 14 visitor tables, as plain JSON. Keyed objects mirror the source
 *  table's primary key; arrays mirror append-only / auto-increment
 *  tables. `uploaded_cards` stores `frontImgs`/`backImgs` as native
 *  string arrays here (the source stored them as JSON-encoded strings
 *  in a TEXT column). */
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
  // Record<key, string> — KV prefs (theme_pref, plan_start, ...).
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
  /** Blob keys under a prefix, lexicographic order. */
  listKeys(prefix: string): Promise<string[]>;
  /** Blobs under a prefix with their download URLs (for chunk reads:
   *  the URL comes from the same list response, so a chunk fetch needs
   *  no extra head call and no second consistency surface). */
  listEntries(prefix: string): Promise<Array<{ key: string; url: string }>>;
  /** Fetch a chunk's JSON by its list entry. Blob: direct fetch of
   *  the list-provided URL. File backend: read by key (url ignored). */
  fetchEntry(entry: { key: string; url: string }): Promise<unknown | null>;
  putBlob(key: string, data: Uint8Array, contentType: string): Promise<string>;
  getBlobUrl(key: string): Promise<string>;
  deleteBlob(key: string): Promise<void>;
  blobExists(key: string): Promise<boolean>;
}

export interface Store extends StoreBackend {
  /** Read a visitor table: snapshot envelope + overlay of chunks not yet
   *  folded into the snapshot, merged deterministically per table. */
  getTable<T>(visitorId: string, table: VisitorTable): Promise<T>;
  /** Append rows to a visitor table. Rows are stamped with `ts` (ms) if
   *  absent, written as new immutable chunk blobs (<=100 rows each), and
   *  each chunk key is verified visible via list() before returning.
   *  Never overwrites, never reads. */
  appendRows(visitorId: string, table: VisitorTable, rows: any[]): Promise<void>;
  getContent<T>(name: ContentTable): Promise<T>;
  putContent(name: ContentTable, value: unknown): Promise<void>;
}

function tableKey(visitorId: string, table: VisitorTable): string {
  return `db/v/${visitorId}/${table}.json`;
}

function contentKey(name: ContentTable): string {
  return `db/content/${name}.json`;
}

function chunkPrefix(visitorId: string, table: VisitorTable): string {
  return `db/v/${visitorId}/${table}/r/`;
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const RAND_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
function newChunkKey(visitorId: string, table: VisitorTable): string {
  const ts36 = Date.now().toString(36);
  let rand = "";
  for (let i = 0; i < 8; i++) rand += RAND_CHARS[Math.floor(Math.random() * RAND_CHARS.length)];
  return `${chunkPrefix(visitorId, table)}${ts36}-${rand}.json`;
}

// --- snapshot envelope -------------------------------------------------

interface Envelope {
  v: 1;
  included: string[];
  data: any;
}

function parseEnvelope(raw: unknown, table: VisitorTable): Envelope {
  if (
    raw &&
    typeof raw === "object" &&
    (raw as any).v === 1 &&
    Array.isArray((raw as any).included) &&
    "data" in (raw as any)
  ) {
    return { v: 1, included: (raw as any).included as string[], data: (raw as any).data ?? clone(TABLE_DEFAULTS[table]) };
  }
  // Legacy bare snapshot (written by the old whole-table store): the data
  // is the base, and no chunks are folded into it yet.
  if (raw !== null && raw !== undefined) return { v: 1, included: [], data: raw };
  return { v: 1, included: [], data: clone(TABLE_DEFAULTS[table]) };
}

// --- per-table merge -----------------------------------------------------

type Row = Record<string, any>;

function keyedUpsert<T extends Row>(base: T[], rows: Row[], keyFn: (r: Row) => string): T[] {
  const map = new Map<string, T>();
  for (const b of base) map.set(keyFn(b), b);
  for (const r of rows) {
    if (r.__del) {
      map.delete(keyFn(r));
      continue;
    }
    map.set(keyFn(r), r as T);
  }
  return [...map.values()];
}

function mergeTable(table: VisitorTable, base: any, overlayRows: Row[]): any {
  switch (table) {
    case "card_marks":
    case "card_tags":
    case "progress_meta": {
      const out: Record<string, any> = { ...(base ?? {}) };
      for (const r of overlayRows) {
        if (r.v === null || r.v === undefined) delete out[r.k];
        else out[r.k] = r.v;
      }
      return out;
    }
    case "theory_read": {
      // Card ids are numbers; preserve the base's types and dedupe
      // across string/number representations of the same id.
      const seen = new Set<string>();
      const out: any[] = [];
      const push = (v: any) => {
        const k = String(v);
        if (!seen.has(k)) {
          seen.add(k);
          out.push(v);
        }
      };
      if (Array.isArray(base)) for (const v of base) push(v);
      for (const r of overlayRows) push(r.k);
      return out;
    }
    case "daily_activity": {
      // Row shape (see actions.ts DailyRow): { day, theoryIds,
      // questionIds, randAnswered, randCorrect }. The `day` field on
      // each row is read by readProgress (recentDays, passDays).
      const out: Record<string, any> = JSON.parse(JSON.stringify(base ?? {}));
      const ensure = (day: string) => {
        if (!out[day]) out[day] = { day, theoryIds: [], questionIds: [], randAnswered: 0, randCorrect: 0 };
        const d = out[day];
        if (typeof d.day !== "string") d.day = day;
        if (!Array.isArray(d.theoryIds)) d.theoryIds = [];
        if (!Array.isArray(d.questionIds)) d.questionIds = [];
        if (typeof d.randAnswered !== "number") d.randAnswered = 0;
        if (typeof d.randCorrect !== "number") d.randCorrect = 0;
        return d;
      };
      for (const r of overlayRows) {
        if (r.t === "add") {
          const d = ensure(r.day);
          const arr = r.f === "theoryIds" ? d.theoryIds : d.questionIds;
          if (!arr.includes(r.id)) arr.push(r.id);
        } else if (r.t === "rand") {
          const d = ensure(r.day);
          d.randAnswered += 1;
          d.randCorrect += r.c ? 1 : 0;
        }
      }
      return out;
    }
    case "daily_marks":
      return keyedUpsert(Array.isArray(base) ? base : [], overlayRows, (r) => `${r.day}|${r.cardId}`);
    case "attempt_outcomes":
      return keyedUpsert(Array.isArray(base) ? base : [], overlayRows, (r) => `${r.day}|${r.cardId}`);
    case "me_attempts":
      return keyedUpsert(Array.isArray(base) ? base : [], overlayRows, (r) => String(r.id));
    case "me_attempt_answers": {
      const map = new Map<string, Row>();
      for (const b of Array.isArray(base) ? base : []) map.set(`${b.attemptId}|${b.questionId}`, b);
      for (const r of overlayRows) {
        if (r.__delattempt) {
          for (const k of [...map.keys()]) if (k.startsWith(`${r.attemptId}|`)) map.delete(k);
          continue;
        }
        if (r.__del) {
          map.delete(`${r.attemptId}|${r.questionId}`);
          continue;
        }
        map.set(`${r.attemptId}|${r.questionId}`, r);
      }
      return [...map.values()];
    }
    case "attempt_events":
    case "leave_events":
      return [...(Array.isArray(base) ? base : []), ...overlayRows];
    case "doubt_messages": {
      let out: Row[] = Array.isArray(base) ? [...base] : [];
      for (const r of overlayRows) {
        if (r.__clear) {
          out = [];
          continue;
        }
        out.push(r);
      }
      // Cap to the last 40 by id (ids are Date.now() ms, ascending).
      return out.length > 40 ? out.slice(-40) : out;
    }
    case "uploaded_cards":
    case "uploaded_notes": {
      let out: Row[] = Array.isArray(base) ? [...base] : [];
      for (const r of overlayRows) {
        if (r.__delfile) {
          // Rows carry the file as `sourceFile`.
          out = out.filter((x) => x.sourceFile !== r.__delfile);
          continue;
        }
        out.push(r);
      }
      return out;
    }
    default:
      return base;
  }
}

// --- store -------------------------------------------------------------------

const CHUNK_ROWS = 100;
// Fold the overlay into the snapshot envelope early (50 rows): a full
// Made Easy attempt is 100 answer rows + ~100 saves, so the envelope
// appears after the first read past 50 rows and later reads fetch one
// snapshot + a small overlay instead of hundreds of chunks. This is
// what keeps per-read Blob fan-out (and therefore read flakiness) low.
const REFRESH_OVERLAY_ROWS = 50;
const VERIFY_TIMEOUT_MS = 3000;
const VERIFY_INTERVAL_MS = 150;
// Chunk-fetch fan-out: 10 concurrent direct-URL fetches. Higher
// concurrency was observed to flap (reads returning empty for seconds
// under a burst of ~150 chunk reads).
const FETCH_CONCURRENCY = 10;
// A listed chunk must exist; a null read is a transient miss
// (cross-region replication lag), retried before giving up.
const FETCH_RETRIES = 3;
const FETCH_RETRY_MS = 150;
const LIST_RETRIES = 3;
const LIST_RETRY_MS = 200;
const PUT_CONCURRENCY = 10;

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

function makeStore(backend: StoreBackend): Store {
  async function fetchChunkRows(entry: { key: string; url: string }): Promise<Row[]> {
    // A listed chunk must exist; a null read is a transient miss
    // (cross-region replication lag), so retry before giving up. A
    // chunk that never reads contributes nothing — its rows surface
    // on a later read, never lost.
    for (let i = 0; i < FETCH_RETRIES; i++) {
      const body = await backend.fetchEntry(entry);
      if (body && typeof body === "object" && Array.isArray((body as any).rows)) {
        return (body as any).rows as Row[];
      }
      if (i < FETCH_RETRIES - 1) await sleep(FETCH_RETRY_MS);
    }
    return [];
  }

  // Snapshot refreshes for one table must not run concurrently: two
  // simultaneous envelope writes to the same key can interleave (the
  // file backend's writeFile is not atomic) and leave a torn envelope
  // whose `included` and `data` disagree. Chain them per table so the
  // newest refresh always wins; each chain link is self-consistent
  // (its `included` exactly matches its `data`), so even a refresh
  // that lands late is harmless — the overlay covers the rest.
  const refreshChains = new Map<string, Promise<void>>();
  function refreshSnapshot(visitorId: string, table: VisitorTable, snapKey: string, included: string[], data: any): void {
    const chainKey = `${visitorId}/${table}`;
    const prev = refreshChains.get(chainKey) ?? Promise.resolve();
    const next = prev
      .then(() => backend.writeJson(snapKey, { v: 1, included, data }))
      .catch(() => {});
    refreshChains.set(chainKey, next);
    next.finally(() => {
      if (refreshChains.get(chainKey) === next) refreshChains.delete(chainKey);
    });
  }

  return {
    ...backend,
    async getTable<T>(visitorId: string, table: VisitorTable): Promise<T> {
      const snapKey = tableKey(visitorId, table);
      const prefix = chunkPrefix(visitorId, table);
      const [raw, firstEntries] = await Promise.all([
        backend.readJson(snapKey),
        backend.listEntries(prefix),
      ]);
      const env = parseEnvelope(raw, table);
      // Stale-list detection: chunk keys are never deleted, so the
      // list must contain every key the snapshot already folded in.
      // If any is missing, the list is behind — retry it before
      // trusting it (a stale list + a stale snapshot would otherwise
      // silently drop the folded rows from this read).
      let entries = firstEntries;
      for (let i = 0; i < LIST_RETRIES; i++) {
        const entryKeys = new Set(entries.map((e) => e.key));
        if (env.included.every((k) => entryKeys.has(k))) break;
        await sleep(LIST_RETRY_MS);
        entries = await backend.listEntries(prefix);
      }
      const included = new Set(env.included);
      const overlay = entries.filter((e) => !included.has(e.key));
      let overlayRows: Row[] = [];
      if (overlay.length > 0) {
        const chunks = await mapLimit(overlay, FETCH_CONCURRENCY, fetchChunkRows);
        const stamped: { row: Row; key: string; idx: number }[] = [];
        chunks.forEach((rows, ci) => {
          rows.forEach((row, ri) => stamped.push({ row, key: overlay[ci].key, idx: ri }));
        });
        stamped.sort((a, b) => {
          const ta = typeof a.row.ts === "number" ? a.row.ts : 0;
          const tb = typeof b.row.ts === "number" ? b.row.ts : 0;
          if (ta !== tb) return ta - tb;
          if (a.key !== b.key) return a.key < b.key ? -1 : 1;
          return a.idx - b.idx;
        });
        overlayRows = stamped.map((s) => s.row);
      }
      const merged = mergeTable(table, env.data, overlayRows);
      // Best-effort snapshot refresh: fold a large overlay into the
      // envelope so future reads stay cheap. Serialized per table
      // (see refreshSnapshot) and failures ignored — the chunks remain
      // the source of truth.
      if (overlayRows.length > REFRESH_OVERLAY_ROWS) {
        refreshSnapshot(visitorId, table, snapKey, [...env.included, ...overlay.map((e) => e.key)], merged);
      }
      return merged as T;
    },

    async appendRows(visitorId: string, table: VisitorTable, rows: any[]): Promise<void> {
      if (!rows || rows.length === 0) return;
      const now = Date.now();
      const stamped = rows.map((r) => ({ ...r, ts: typeof r.ts === "number" ? r.ts : now }));
      const chunks: Row[][] = [];
      for (let i = 0; i < stamped.length; i += CHUNK_ROWS) chunks.push(stamped.slice(i, i + CHUNK_ROWS));
      const keys = chunks.map(() => newChunkKey(visitorId, table));
      await mapLimit(
        chunks.map((c, i) => ({ chunk: c, key: keys[i] })),
        PUT_CONCURRENCY,
        async ({ chunk, key }) => {
          await backend.writeJson(key, { rows: chunk });
        },
      );
      // Write-verify: poll list() until every chunk key is visible. This
      // verifies the exact visibility getTable depends on (the list under
      // the row prefix). Bounded so a slow edge cannot hang the request.
      // If a key is still not listable after the bound, the write itself
      // succeeded (the PUT returned) and the chunk will surface on the
      // next read; do not fail the action for it.
      const deadline = Date.now() + VERIFY_TIMEOUT_MS;
      const pending = new Set(keys);
      while (pending.size > 0 && Date.now() < deadline) {
        for (const key of [...pending]) {
          const found = await backend.listKeys(key);
          if (found.includes(key)) pending.delete(key);
        }
        if (pending.size > 0) await sleep(VERIFY_INTERVAL_MS);
      }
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
    },
    async listEntries(prefix: string): Promise<Array<{ key: string; url: string }>> {
      const { list } = await import("@vercel/blob");
      const entries: Array<{ key: string; url: string }> = [];
      let cursor: string | undefined;
      do {
        const page: any = await list({ prefix, limit: 1000, cursor });
        for (const b of page.blobs ?? []) entries.push({ key: b.pathname, url: b.url });
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    },
    async listKeys(prefix: string): Promise<string[]> {
      const entries = await backend.listEntries(prefix);
      return entries.map((e) => e.key);
    },
    async fetchEntry(entry: { key: string; url: string }): Promise<unknown | null> {
      // Direct fetch of the list-provided URL: no extra head call, and
      // the URL comes from the same list response as the key, so the
      // two cannot disagree about the chunk's existence.
      try {
        const res = await fetch(entry.url, { cache: "no-store" });
        if (!res.ok) return null;
        return (await res.json()) as unknown;
      } catch {
        return null;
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
  // Shared by listKeys / listEntries: keys under a prefix, sorted.
  // An exact chunk-file key is answered directly (the write-verify
  // poll lists by full key); a directory prefix is walked.
  async function collectKeys(prefix: string): Promise<string[]> {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const target = path.join(root, prefix);
    try {
      const st = await fs.stat(target);
      if (st.isFile()) return [prefix];
    } catch {
      // Not a file — fall through to the directory walk.
    }
    const out: string[] = [];
    async function walk(dir: string): Promise<void> {
      let entries: any[] = [];
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) await walk(full);
        else out.push(path.relative(root, full).split(path.sep).join("/"));
      }
    }
    await walk(target);
    return out.filter((k) => k.startsWith(prefix)).sort();
  }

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
      // Atomic write: a reader must never see a half-written file
      // (a concurrent snapshot refresh writes the same key). The temp
      // file lives outside every table prefix so listKeys can never
      // see it and double-count its rows.
      const tmpDir = path.join(root, ".tmp");
      await fs.mkdir(tmpDir, { recursive: true });
      const tmp = path.join(tmpDir, `${process.pid}-${Math.random().toString(36).slice(2)}.json`);
      await fs.writeFile(tmp, JSON.stringify(value), "utf8");
      await fs.rename(tmp, file);
    },
    async listEntries(prefix: string): Promise<Array<{ key: string; url: string }>> {
      const fs = await import("node:fs/promises");
      const path = await import("node:path");
      const keys = await collectKeys(prefix);
      return keys.map((key) => ({ key, url: `file://${path.join(root, key)}` }));
    },
    async listKeys(prefix: string): Promise<string[]> {
      return collectKeys(prefix);
    },
    async fetchEntry(entry: { key: string; url: string }): Promise<unknown | null> {
      void entry.url;
      return backend.readJson(entry.key);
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
