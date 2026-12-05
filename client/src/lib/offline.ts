// On-device offline support (user request, 2026-12-02: "I should be
// able to access the notes while offline").
//
// Three pieces, all stored on the device itself:
//
//  1. A snapshot of the last progress payload the server returned
//     (localStorage). The deck used to refuse to open when
//     getProgress failed; now a failed load falls back to this copy,
//     so the deck — and the Notes tab inside it — opens with no
//     connection at all. All-time state (marks, passes, totals,
//     preferences) carries over as of the last sync; when the
//     calendar has moved on since the snapshot, the day layer
//     (today's counters and marks, the daily-subject pick) resets,
//     exactly as the server's own morning reset would present it.
//  2. A queue of progress mutations made while the server was
//     unreachable (localStorage). Mutations are replayed to the
//     server in order when it answers again, so marks made offline
//     are kept, not lost. The server actions are set-valued wherever
//     it matters (marks, preferences, tags, daily subjects), so a
//     replay lands the same state the user saw; the counter-style
//     actions (random-question totals, leaves, attempt events) can
//     in one narrow case count twice — when the server committed a
//     write but its response never reached the device, the replay
//     cannot tell that apart from a write that never arrived.
//  3. The notes catalogue (localStorage) plus the PDF bytes
//     themselves (IndexedDB, one Blob per subject). The PDFs total
//     ~26 MB — too big for localStorage — and are saved only when
//     the user asks (per PDF or "Save all"), never silently. A saved
//     PDF opens from the device copy; the in-app reader never needs
//     the network for it again.

import type { ProgressData } from "./progress";

const PROGRESS_KEY = "eseOfflineProgressV1";
const NOTES_KEY = "eseOfflineNotesV1";
const QUEUE_KEY = "eseOfflineQueueV1";

function lsGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function lsSet(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function lsDel(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* storage unavailable — nothing to clear */
  }
}

/* ================= progress snapshot ================= */

export interface ProgressSnapshot {
  /** The local day (YYYY-MM-DD) this payload was loaded for. */
  day: string;
  data: ProgressData;
}

export function saveProgressSnapshot(day: string, data: ProgressData): void {
  const payload = JSON.stringify({ day, data } satisfies ProgressSnapshot);
  if (lsSet(PROGRESS_KEY, payload)) return;
  // Quota fallback: the doubt history is the bulkiest part of the
  // payload and the assistant needs the server anyway, so the
  // on-device copy drops it rather than failing to save at all.
  lsSet(PROGRESS_KEY, JSON.stringify({ day, data: { ...data, doubts: [] } }));
}

export function loadProgressSnapshot(): ProgressSnapshot | null {
  const raw = lsGet(PROGRESS_KEY);
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object") return null;
    const snap = v as ProgressSnapshot;
    const d = snap.data as ProgressData | undefined;
    if (typeof snap.day !== "string" || !d || typeof d !== "object") return null;
    // Light structural check, so a snapshot written by an older build
    // with a different payload shape is ignored instead of trusted.
    if (!d.marks || typeof d.marks !== "object") return null;
    if (!d.today || typeof d.today !== "object") return null;
    if (typeof d.planStart !== "string") return null;
    return snap;
  } catch {
    return null;
  }
}

/** The snapshot's progress presented for `today`: all-time state
 *  carries over untouched; when the calendar has moved on since the
 *  snapshot was taken, the day layer resets (today's counters and
 *  marks, the daily-subject pick, today's leave count) — the same
 *  fresh morning the server would return. */
export function snapshotForToday(snap: ProgressSnapshot, today: string): ProgressData {
  if (snap.day === today) return snap.data;
  return {
    ...snap.data,
    today: { day: today, theoryIds: [], questionIds: [], randAnswered: 0, randCorrect: 0 },
    todayMarks: {},
    dailySubjects: [],
    dailySubjectsDay: "",
    leavesToday: 0,
  };
}

/* ================= mutation queue ================= */

export interface QueuedMutation {
  action: string;
  args: Record<string, unknown>;
}

export function loadMutationQueue(): QueuedMutation[] {
  const raw = lsGet(QUEUE_KEY);
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v.filter(
      (e): e is QueuedMutation =>
        !!e &&
        typeof e === "object" &&
        typeof (e as QueuedMutation).action === "string" &&
        !!(e as QueuedMutation).args &&
        typeof (e as QueuedMutation).args === "object",
    );
  } catch {
    return [];
  }
}

export function saveMutationQueue(queue: QueuedMutation[]): void {
  if (queue.length === 0) {
    lsDel(QUEUE_KEY);
    return;
  }
  lsSet(QUEUE_KEY, JSON.stringify(queue));
}

/* ================= notes catalogue snapshot ================= */

/** One notes-catalogue row as cached on the device (same shape the
 *  Notes tab renders; `url` is the last blob URL the server issued —
 *  only used to fetch a not-yet-saved PDF, never for a saved one). */
export interface OfflineNoteMeta {
  id: number;
  subj: string;
  title: string;
  filename: string;
  pages: number;
  sizeBytes: number;
  url: string;
}

export function saveNotesCatalogue(notes: OfflineNoteMeta[]): void {
  lsSet(NOTES_KEY, JSON.stringify(notes));
}

export function loadNotesCatalogue(): OfflineNoteMeta[] | null {
  const raw = lsGet(NOTES_KEY);
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return null;
    const rows = v.filter(
      (e): e is OfflineNoteMeta =>
        !!e &&
        typeof e === "object" &&
        typeof (e as OfflineNoteMeta).id === "number" &&
        typeof (e as OfflineNoteMeta).title === "string" &&
        typeof (e as OfflineNoteMeta).filename === "string",
    );
    return rows.length > 0 ? rows : null;
  } catch {
    return null;
  }
}

/* ================= notes PDF bytes (IndexedDB) ================= */

const IDB_NAME = "ese-notes-offline";
const IDB_STORE = "pdfs";

export interface StoredPdfMeta {
  id: number;
  sizeBytes: number;
  savedAt: number;
}

interface StoredPdfRecord extends StoredPdfMeta {
  blob: Blob;
}

function openPdfDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(IDB_STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB could not be opened"));
  });
}

async function idbRun<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openPdfDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, mode);
      const req = run(tx.objectStore(IDB_STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    });
  } finally {
    db.close();
  }
}

/** Store one PDF's bytes on the device under its catalogue id. */
export async function idbPutPdf(id: number, blob: Blob): Promise<void> {
  const record: StoredPdfRecord = { id, blob, sizeBytes: blob.size, savedAt: Date.now() };
  await idbRun("readwrite", (store) => store.put(record));
}

/** The device copy of one PDF, or null when it was never saved. */
export async function idbGetPdfBlob(id: number): Promise<Blob | null> {
  const rec = await idbRun<StoredPdfRecord | undefined>("readonly", (store) => store.get(id));
  return rec?.blob ?? null;
}

/** Remove one PDF's device copy (the server copy is untouched). */
export async function idbDeletePdf(id: number): Promise<void> {
  await idbRun("readwrite", (store) => store.delete(id));
}

/** Metadata for every PDF saved on the device (no bytes loaded). */
export async function idbListPdfs(): Promise<StoredPdfMeta[]> {
  const all = await idbRun<StoredPdfRecord[]>("readonly", (store) => store.getAll());
  return all.map((r) => ({ id: r.id, sizeBytes: r.sizeBytes, savedAt: r.savedAt }));
}
