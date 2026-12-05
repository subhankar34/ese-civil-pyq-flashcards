// Vercel API for the ESE Civil flashcards deck.
//
// Single endpoint: POST /api/actions
//   Body:   { action, args }
//   Header: x-visitor-id (per-visitor UUID; generated + returned in the
//           response header when missing)
//   Response: the action's JSON payload (same shapes as the source
//           deck's actions — RECON §1). Parse/upload errors are
//           returned as { ok: false, error }; Made Easy actions throw
//           a plain error message (returned as { ok: false, error }
//           with HTTP 400; the client shows it).
//
// Implements all 39 source actions EXCEPT `migrateProgress`, which is
// dropped (fresh start, zero stats — see BUILD_SPEC.md). No `ctx.*`
// calls anywhere; no privileged/host code; no `progress_meta.migrated`
// dependency. All state goes through `api/lib/store.ts`.
//
// Counter-style actions (`recordRandom`, `recordLeave`, and the
// attempt events inside `setMark`) are NOT idempotent — see the
// caveat documented in `api/lib/store.ts`.

import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { isSafeVisitorId, store as defaultStore } from "./lib/store.js";
import type { Store } from "./lib/store.js";
import {
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_CARDS,
  STAGE_ID_RE,
  apkgToCards,
  assembleStaged,
  discardStaged,
  errReason,
  extractApkg,
  extractPdfTextBytes,
  parseBlobKeys,
  parseCsvLike,
  parsePdfText,
  parseTextLike,
  readStagedMedia,
  stageChunk,
  stageDir,
} from "./lib/uploads.js";
import type { ParsedCard, ParsedNote } from "./lib/uploads.js";
import { callLlm, callLlmWithTools, callWebSearch, llmConfigured, searchConfigured } from "./lib/agent.js";
import { CHANGE_TOOL_ACTIONS, describeChange, tryChangeIntent } from "./lib/changes.js";
import type { ChangeCardContext } from "./lib/changes.js";
import { findNotesPdfDir, seedMeContent, seedNotesPdfs } from "./lib/seedContent.js";
import type { MeQuestionRow, MeTestRow, NotesPdfRow } from "./lib/seedContent.js";

export interface ActionContext {
  store: Store;
  visitorId: string;
}

type Args = Record<string, any>;

/* ================= validation helpers ================= */

function fail(msg: string): never {
  throw new Error(msg);
}

function reqStr(args: Args, key: string, max = 100000): string {
  const v = args[key];
  if (typeof v !== "string" || v.length === 0) fail(`${key} must be a non-empty string`);
  if (v.length > max) fail(`${key} is too long`);
  return v;
}

function optStr(args: Args, key: string, def = ""): string {
  const v = args[key];
  return typeof v === "string" ? v : def;
}

function reqInt(args: Args, key: string, min: number, max: number): number {
  const v = args[key];
  if (!Number.isInteger(v) || v < min || v > max) fail(`${key} must be an integer ${min}–${max}`);
  return v as number;
}

function reqBool(args: Args, key: string): boolean {
  if (typeof args[key] !== "boolean") fail(`${key} must be a boolean`);
  return args[key] as boolean;
}

function reqDay(args: Args, key: string): string {
  const v = args[key];
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) fail(`${key} must be a YYYY-MM-DD date`);
  return v;
}

function reqEnum<T extends string>(args: Args, key: string, values: readonly T[]): T {
  const v = args[key];
  if (typeof v !== "string" || !(values as readonly string[]).includes(v)) {
    fail(`${key} must be one of ${values.join(", ")}`);
  }
  return v as T;
}

function reqArr(args: Args, key: string): unknown[] {
  const v = args[key];
  if (!Array.isArray(v)) fail(`${key} must be an array`);
  return v;
}

const SUBJ_KEYS = [
  "BMC", "SOM", "Structural", "Steel", "RCC", "CPM", "Fluid", "OCF",
  "Hydrology", "Irrigation", "Environment", "Soil", "Survey", "Highway",
  "Railway", "Construction", "Unclassified",
] as const;
type SubjKey = (typeof SUBJ_KEYS)[number];

const MARK_VALUES = ["got", "shaky"] as const;
type Mark = (typeof MARK_VALUES)[number];

/* ================= progress_meta helpers ================= */

type Meta = Record<string, string>;

async function readMeta(ctx: ActionContext): Promise<Meta> {
  return ctx.store.getTable<Meta>(ctx.visitorId, "progress_meta");
}

async function writeMeta(ctx: ActionContext, key: string, value: string): Promise<void> {
  // Row append, no read: a meta op row can never clobber another write.
  await ctx.store.appendRows(ctx.visitorId, "progress_meta", [{ k: key, v: value }]);
}

async function writeMetas(ctx: ActionContext, pairs: [string, string][]): Promise<void> {
  await ctx.store.appendRows(
    ctx.visitorId,
    "progress_meta",
    pairs.map(([k, v]) => ({ k, v })),
  );
}

/* ================= calendar helpers (UTC, as in the source) ================= */

function shiftDay(day: string, delta: number): string {
  const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) + delta * 86400000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${dt.getUTCFullYear()}-${p(dt.getUTCMonth() + 1)}-${p(dt.getUTCDate())}`;
}

function weekStartOf(day: string): string {
  const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return shiftDay(day, -((dow + 6) % 7)); // back to Monday
}

interface Leaves {
  leavesToday: number;
  leavesWeek: number;
  leavesWeekDays: { day: string; count: number }[];
}

interface LeaveEventRow {
  id: number;
  day: string;
  atMs: number;
}

async function readLeaves(ctx: ActionContext, today: string): Promise<Leaves> {
  const rows = await ctx.store.getTable<LeaveEventRow[]>(ctx.visitorId, "leave_events");
  const start = weekStartOf(today);
  const days = Array.from({ length: 7 }, (_, i) => shiftDay(start, i));
  const counts = new Map<string, number>();
  for (const r of rows) {
    if (r.day >= (days[0] as string) && r.day <= (days[6] as string)) {
      counts.set(r.day, (counts.get(r.day) ?? 0) + 1);
    }
  }
  const leavesWeekDays = days.map((day) => ({ day, count: counts.get(day) ?? 0 }));
  return {
    leavesToday: counts.get(today) ?? 0,
    leavesWeek: leavesWeekDays.reduce((s, d) => s + d.count, 0),
    leavesWeekDays,
  };
}

/* ================= daily_activity helpers ================= */

interface DailyRow {
  day: string;
  theoryIds: number[];
  questionIds: number[];
  randAnswered: number;
  randCorrect: number;
}

type DailyActivity = Record<string, DailyRow>;

async function dailyAdd(
  ctx: ActionContext,
  day: string,
  field: "theoryIds" | "questionIds",
  cardId: number,
): Promise<void> {
  // Set-add op row; the merge dedupes ids, so no read is needed.
  await ctx.store.appendRows(ctx.visitorId, "daily_activity", [{ t: "add", day, f: field, id: cardId }]);
}

function parseIds(v: unknown): number[] {
  return Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : [];
}

/* ================= getProgress ================= */

const PALETTE_VALUES = [
  "spectrum", "teal", "indigo", "forest", "sand", "rose",
  "slate", "aurora", "sunset", "lagoon", "orchid",
] as const;

const CSCHEME_VALUES = ["spectrum", "cream", "mint", "sky", "rose", "sand", "slate"] as const;
const PLAN_RANGE_VALUES = ["daywise", "weekwise", "fortnight", "monthwise"] as const;
const PROG_METRIC_VALUES = ["cards", "questions", "qattempted", "theory", "accuracy", "attempts"] as const;

function readPalette(raw: string | undefined): string {
  if (raw === "violet") return "indigo";
  return (PALETTE_VALUES as readonly string[]).includes(raw ?? "") ? (raw as string) : "spectrum";
}

function readCscheme(raw: string | undefined): string {
  return (CSCHEME_VALUES as readonly string[]).includes(raw ?? "") ? (raw as string) : "spectrum";
}

function readFluidAccent(raw: string | undefined): string {
  return raw && /^#[0-9A-F]{6}$/.test(raw) ? raw : "";
}

function readFluidRecents(raw: string | undefined): string[] {
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(v)) return [];
    return v
      .filter((x): x is string => typeof x === "string" && /^#[0-9A-F]{6}$/.test(x))
      .slice(0, 8);
  } catch {
    return [];
  }
}

interface AttemptOutcomeRow {
  day: string;
  cardId: number;
  correct: number;
}

interface AttemptEventRow {
  id: number;
  day: string;
  kind: string;
  correct: number;
}

interface DailyMarkRow {
  day: string;
  cardId: number;
  mark: Mark;
}

interface DoubtRow {
  id: number;
  role: string;
  text?: string;
  html?: string;
}

async function readProgress(ctx: ActionContext, today: string): Promise<Record<string, unknown>> {
  const [
    markRows,
    readRows,
    meta,
    activity,
    doubtRows,
    outcomeRows,
    eventRows,
    dailyMarkRows,
    tagRows,
    leaveRows,
  ] = await Promise.all([
    ctx.store.getTable<Record<string, Mark>>(ctx.visitorId, "card_marks"),
    ctx.store.getTable<number[]>(ctx.visitorId, "theory_read"),
    readMeta(ctx),
    ctx.store.getTable<DailyActivity>(ctx.visitorId, "daily_activity"),
    ctx.store.getTable<DoubtRow[]>(ctx.visitorId, "doubt_messages"),
    ctx.store.getTable<AttemptOutcomeRow[]>(ctx.visitorId, "attempt_outcomes"),
    ctx.store.getTable<AttemptEventRow[]>(ctx.visitorId, "attempt_events"),
    ctx.store.getTable<DailyMarkRow[]>(ctx.visitorId, "daily_marks"),
    ctx.store.getTable<Record<string, string>>(ctx.visitorId, "card_tags"),
    ctx.store.getTable<LeaveEventRow[]>(ctx.visitorId, "leave_events"),
  ]);

  // The planner window starts the first day progress is ever loaded.
  let planStart = meta["plan_start"] ?? "";
  if (!planStart) {
    planStart = today;
    await writeMeta(ctx, "plan_start", today);
  }

  const marks: Record<string, Mark> = { ...markRows };

  const byDay = new Map<string, { a: number; c: number }>();
  for (const r of outcomeRows) {
    const e = byDay.get(r.day) ?? { a: 0, c: 0 };
    e.a += 1;
    if (r.correct === 1) e.c += 1;
    byDay.set(r.day, e);
  }
  const sortDays = (m: Map<string, { a: number; c: number }>) =>
    [...m.entries()]
      .map(([day, v]) => ({ day, a: v.a, c: v.c }))
      .sort((x, y) => (x.day < y.day ? -1 : x.day > y.day ? 1 : 0));

  const eventsByDay = new Map<string, { a: number; c: number }>();
  const eventsByDayPyq = new Map<string, { a: number; c: number }>();
  const eventsByDayRandom = new Map<string, { a: number; c: number }>();
  for (const r of eventRows) {
    const bump = (m: Map<string, { a: number; c: number }>) => {
      const e = m.get(r.day) ?? { a: 0, c: 0 };
      e.a += 1;
      if (r.correct === 1) e.c += 1;
      m.set(r.day, e);
    };
    bump(eventsByDay);
    bump(r.kind === "pyq" ? eventsByDayPyq : eventsByDayRandom);
  }

  const todayMarks: Record<string, Mark> = {};
  for (const r of dailyMarkRows) {
    if (r.day === today) todayMarks[String(r.cardId)] = r.mark;
  }

  // Pass counts for the planner's three-round plan: the distinct days
  // each card was worked, from the per-day stores — daily_marks and
  // daily_activity. A card completed all-time but with no per-day
  // record still counts one pass.
  const passDays = new Map<number, Set<string>>();
  const notePassDay = (cardId: number, day: string) => {
    const s = passDays.get(cardId) ?? new Set<string>();
    s.add(day);
    passDays.set(cardId, s);
  };
  for (const r of dailyMarkRows) notePassDay(r.cardId, r.day);
  for (const r of Object.values(activity)) {
    for (const id of parseIds(r.theoryIds)) notePassDay(id, r.day);
    for (const id of parseIds(r.questionIds)) notePassDay(id, r.day);
  }
  const passes: Record<string, number> = {};
  for (const [id, days] of passDays) passes[String(id)] = days.size;
  for (const k of Object.keys(marks)) {
    if ((passes[k] ?? 0) < 1) passes[k] = 1;
  }
  for (const id of readRows) {
    const k = String(id);
    if ((passes[k] ?? 0) < 1) passes[k] = 1;
  }

  const recentDays = [...Object.values(activity)]
    .sort((x, y) => (x.day < y.day ? 1 : x.day > y.day ? -1 : 0))
    .slice(0, 7)
    .map((r) => ({
      day: r.day,
      theoryIds: parseIds(r.theoryIds),
      questionIds: parseIds(r.questionIds),
    }));

  const daily = activity[today];
  const leaves = await (async (): Promise<Leaves> => {
    const start = weekStartOf(today);
    const days = Array.from({ length: 7 }, (_, i) => shiftDay(start, i));
    const counts = new Map<string, number>();
    for (const r of leaveRows) counts.set(r.day, (counts.get(r.day) ?? 0) + 1);
    const leavesWeekDays = days.map((day) => ({ day, count: counts.get(day) ?? 0 }));
    return {
      leavesToday: counts.get(today) ?? 0,
      leavesWeek: leavesWeekDays.reduce((s, d) => s + d.count, 0),
      leavesWeekDays,
    };
  })();

  return {
    marks,
    theoryRead: [...readRows],
    rand: (() => {
      // All-time Random totals are derived from the attempt-event log
      // (recordRandom appends exactly one "random" event per call), not
      // from meta counters, so a counter can never be lost to a stale
      // read. Exactly equivalent to the old rand_a/rand_c counters,
      // including the offline-replay double-count behaviour.
      let a = 0;
      let c = 0;
      for (const e of eventsByDayRandom.values()) {
        a += e.a;
        c += e.c;
      }
      return { a, c };
    })(),
    today: {
      day: today,
      theoryIds: daily ? parseIds(daily.theoryIds) : [],
      questionIds: daily ? parseIds(daily.questionIds) : [],
      randAnswered: daily?.randAnswered ?? 0,
      randCorrect: daily?.randCorrect ?? 0,
    },
    attemptDays: sortDays(byDay),
    attemptEventDays: sortDays(eventsByDay),
    attemptEventDaysPyq: sortDays(eventsByDayPyq),
    attemptEventDaysRandom: sortDays(eventsByDayRandom),
    recentDays,
    todayMarks,
    passes,
    tags: { ...tagRows },
    planStart,
    doubts: doubtRows.slice(-40).map((r) =>
      r.role === "u" ? { r: "u" as const, t: r.text ?? "" } : { r: "a" as const, h: r.html ?? "" },
    ),
    theme: (["light", "dark", "system"] as const).includes(
      (meta["theme_pref"] ?? "") as "light" | "dark" | "system",
    )
      ? (meta["theme_pref"] as "light" | "dark" | "system")
      : "system",
    design: meta["design_pref"] === "dashboard" ? "dashboard" : "classic",
    palette: readPalette(meta["palette_pref"]),
    cscheme: readCscheme(meta["cscheme_pref"]),
    fluidAccent: readFluidAccent(meta["fluid_accent"]),
    fluidAccent2: readFluidAccent(meta["fluid_accent2"]),
    fluidRecents: readFluidRecents(meta["fluid_recents"]),
    planRange: (PLAN_RANGE_VALUES as readonly string[]).includes(meta["plan_range"] ?? "")
      ? meta["plan_range"]
      : "fortnight",
    progMetric: (PROG_METRIC_VALUES as readonly string[]).includes(meta["prog_metric"] ?? "")
      ? meta["prog_metric"]
      : "cards",
    webAccess: meta["web_access_pref"] !== "off",
    leavesToday: leaves.leavesToday,
    leavesWeek: leaves.leavesWeek,
    leavesWeekDays: leaves.leavesWeekDays,
    breakUntil: (() => {
      const until = Number(meta["break_until"] ?? 0) || 0;
      return until > Date.now() ? until : 0;
    })(),
    dailySubjects: (() => {
      try {
        const v: unknown = JSON.parse(meta["daily_subjects"] ?? "[]");
        return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
      } catch {
        return [] as string[];
      }
    })(),
    dailySubjectsDay: meta["daily_subjects_day"] ?? "",
  };
}

/* ================= Made Easy shared helpers ================= */

interface MeAttemptRow {
  id: number;
  testId: number;
  mode: string;
  questionCount: number;
  durationSecs: number;
  status: string;
  startedAt: number;
  submittedAt: number | null;
  score: number | null;
  correctCount: number | null;
  incorrectCount: number | null;
  skippedCount: number | null;
  timeUsedSecs: number | null;
}

interface MeAttemptAnswerRow {
  id: number;
  attemptId: number;
  questionId: number;
  selected: string | null;
  markedReview: number;
  timeSpentSecs: number;
}

function meToAttemptSummary(
  a: MeAttemptRow,
  testById: Map<number, MeTestRow>,
): Record<string, unknown> {
  const t = testById.get(a.testId);
  return {
    id: a.id,
    testSlug: t?.slug ?? "",
    testTitle: t?.title ?? "",
    mode: a.mode,
    questionCount: a.questionCount,
    status: a.status,
    startedAt: new Date(a.startedAt).toISOString(),
    submittedAt: a.submittedAt ? new Date(a.submittedAt).toISOString() : null,
    score: a.score,
    correctCount: a.correctCount,
    incorrectCount: a.incorrectCount,
    skippedCount: a.skippedCount,
    timeUsedSecs: a.timeUsedSecs,
  };
}

async function meLoadTestMap(ctx: ActionContext): Promise<Map<number, MeTestRow>> {
  const rows = await ctx.store.getContent<MeTestRow[]>("me_tests");
  return new Map(rows.map((t) => [t.id, t]));
}

function nextId(rows: { id: number }[]): number {
  return rows.reduce((m, r) => Math.max(m, r.id), 0) + 1;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Re-read a visitor table until `find` returns a value (bounded).
// Blob reads are eventually consistent across regions: a row written
// moments ago can be missing from a read for a few seconds. The row
// is durable (an immutable chunk), so a short retry converges instead
// of failing the save. Used only where a specific row must be found
// (Made Easy attempt / answer lookups).
async function findRowWithRetry<T>(
  ctx: ActionContext,
  table: "me_attempts" | "me_attempt_answers",
  find: (rows: T[]) => T | undefined,
  tries = 4,
): Promise<T | undefined> {
  let found: T | undefined;
  for (let i = 0; i < tries; i++) {
    const rows = await ctx.store.getTable<T[]>(ctx.visitorId, table);
    found = find(rows);
    if (found) return found;
    if (i < tries - 1) await sleep(400);
  }
  return found;
}

// Read the answer rows for an attempt, retrying until the full set
// (questionCount rows) is visible. Blob reads can lag the writes by
// seconds; the rows are durable, so a short retry converges instead
// of scoring / showing a partial set.
async function readAttemptAnswers(
  ctx: ActionContext,
  attempt: MeAttemptRow,
  tries = 4,
): Promise<MeAttemptAnswerRow[]> {
  let answers: MeAttemptAnswerRow[] = [];
  for (let i = 0; i < tries; i++) {
    answers = (await ctx.store.getTable<MeAttemptAnswerRow[]>(ctx.visitorId, "me_attempt_answers"))
      .filter((a) => a.attemptId === attempt.id);
    if (answers.length >= attempt.questionCount) break;
    if (i < tries - 1) await sleep(400);
  }
  return answers;
}

/* ================= action handlers ================= */

type Handler = (ctx: ActionContext, args: Args) => Promise<unknown>;

const handlers: Record<string, Handler> = {
  /* ---- progress & preferences ---- */

  async getProgress(ctx, args) {
    return readProgress(ctx, reqDay(args, "today"));
  },

  async setTheme(ctx, args) {
    await writeMeta(ctx, "theme_pref", reqEnum(args, "theme", ["light", "dark", "system"]));
    return { ok: true };
  },

  async setDesign(ctx, args) {
    await writeMeta(ctx, "design_pref", reqEnum(args, "design", ["classic", "dashboard"]));
    return { ok: true };
  },

  async setPalette(ctx, args) {
    await writeMeta(ctx, "palette_pref", reqEnum(args, "palette", PALETTE_VALUES));
    return { ok: true };
  },

  async setFluidColor(ctx, args) {
    // "" clears the fluid colour, so an empty accent is valid here.
    const accentRaw = typeof args["accent"] === "string" ? (args["accent"] as string) : null;
    if (accentRaw == null || accentRaw.length > 7) {
      fail("accent must be a #RRGGBB hex colour or empty");
    }
    if (accentRaw !== "" && !/^#[0-9A-Fa-f]{6}$/.test(accentRaw)) {
      fail("accent must be a #RRGGBB hex colour or empty");
    }
    const accent2Raw = typeof args["accent2"] === "string" ? (args["accent2"] as string) : "";
    if (accent2Raw !== "" && !/^#[0-9A-Fa-f]{6}$/.test(accent2Raw)) {
      fail("accent2 must be a #RRGGBB hex colour or empty");
    }
    const accent = accentRaw.toUpperCase();
    // A combination needs its first colour: clearing the accent
    // clears the pair with it.
    const accent2 = accent ? accent2Raw.toUpperCase() : "";
    const pairs: [string, string][] = [
      ["fluid_accent", accent],
      ["fluid_accent2", accent2],
    ];
    if (accent) {
      const meta = await readMeta(ctx);
      const picked = accent2 && accent2 !== accent ? [accent, accent2] : [accent];
      const recents = [
        ...picked,
        ...readFluidRecents(meta["fluid_recents"]).filter((r) => !picked.includes(r)),
      ].slice(0, 8);
      pairs.push(["fluid_recents", JSON.stringify(recents)]);
    }
    await writeMetas(ctx, pairs);
    return { ok: true };
  },

  async setCscheme(ctx, args) {
    await writeMeta(ctx, "cscheme_pref", reqEnum(args, "cscheme", CSCHEME_VALUES));
    return { ok: true };
  },

  async setWebAccess(ctx, args) {
    await writeMeta(ctx, "web_access_pref", reqBool(args, "on") ? "on" : "off");
    return { ok: true };
  },

  async setPlanRange(ctx, args) {
    await writeMeta(ctx, "plan_range", reqEnum(args, "planRange", PLAN_RANGE_VALUES));
    return { ok: true };
  },

  async setProgMetric(ctx, args) {
    await writeMeta(ctx, "prog_metric", reqEnum(args, "progMetric", PROG_METRIC_VALUES));
    return { ok: true };
  },

  async setDailySubjects(ctx, args) {
    const day = reqDay(args, "day");
    const raw = reqArr(args, "subjects");
    if (raw.length > 6) fail("subjects must have at most 6 entries");
    for (const s of raw) {
      if (typeof s !== "string" || !(SUBJ_KEYS as readonly string[]).includes(s)) {
        fail(`unknown subject key: ${String(s)}`);
      }
    }
    // Dedupe preserving order.
    const subjects = [...new Set(raw as string[])];
    await writeMetas(ctx, [
      ["daily_subjects", JSON.stringify(subjects)],
      ["daily_subjects_day", day],
    ]);
    return { ok: true };
  },

  /* ---- focus guard: leave counter & break (the counter stays;
   *  the 5-minute leave countdown and its alert sound are
   *  client-side and were removed from the Vercel client build —
   *  there is no server state for them and none is added here) ---- */

  async recordLeave(ctx, args) {
    const day = reqDay(args, "day");
    await ctx.store.appendRows(ctx.visitorId, "leave_events", [{ id: Date.now(), day, atMs: Date.now() }]);
    return readLeaves(ctx, day);
  },

  async startBreak(ctx, args) {
    const minutes = reqInt(args, "minutes", 1, 240);
    const breakUntil = Date.now() + minutes * 60000;
    await writeMeta(ctx, "break_until", String(breakUntil));
    return { breakUntil };
  },

  async endBreak(ctx) {
    await writeMeta(ctx, "break_until", "0");
    return { breakUntil: 0 };
  },

  /* ---- marks, attempts, tags ---- */

  async setMark(ctx, args) {
    const cardId = reqInt(args, "cardId", 0, 10_000_000);
    const markRaw = args["mark"];
    if (markRaw !== null && (typeof markRaw !== "string" || !MARK_VALUES.includes(markRaw as Mark))) {
      fail('mark must be "got", "shaky" or null');
    }
    const mark = markRaw as Mark | null;
    const day = reqDay(args, "day");
    const isTheory = reqBool(args, "isTheory");
    const attempt = args["attempt"] === true;

    // All writes are row appends (see store.ts): no read-modify-write,
    // so rapid successive marks cannot lose each other.
    const markOps: any[] = [];
    const dailyMarkRows: any[] = [];
    const activityOps: any[] = [];
    const outcomeRows: any[] = [];
    const eventRows: any[] = [];
    const theoryRows: any[] = [];
    if (mark === null) {
      markOps.push({ k: String(cardId), v: null });
      dailyMarkRows.push({ day, cardId, __del: 1 });
      if (attempt) outcomeRows.push({ day, cardId, __del: 1 });
    } else {
      markOps.push({ k: String(cardId), v: mark });
      dailyMarkRows.push({ day, cardId, mark });
      if (isTheory) {
        theoryRows.push({ k: cardId });
        activityOps.push({ t: "add", day, f: "theoryIds", id: cardId });
      } else {
        activityOps.push({ t: "add", day, f: "questionIds", id: cardId });
      }
      if (attempt) {
        const correct = mark === "got" ? 1 : 0;
        outcomeRows.push({ day, cardId, correct });
        // Every individual attempt also lands in the append-only log
        // the accuracy tracker reads, so re-attempting the same card
        // the same day counts again there (the outcome row above
        // still keeps only the latest verdict for the daily meter).
        // Counter-style: NOT idempotent (see store.ts caveat).
        eventRows.push({ id: Date.now(), day, kind: "pyq", correct });
      }
    }
    await ctx.store.appendRows(ctx.visitorId, "card_marks", markOps);
    await ctx.store.appendRows(ctx.visitorId, "daily_marks", dailyMarkRows);
    if (theoryRows.length > 0) await ctx.store.appendRows(ctx.visitorId, "theory_read", theoryRows);
    if (activityOps.length > 0) await ctx.store.appendRows(ctx.visitorId, "daily_activity", activityOps);
    if (outcomeRows.length > 0) await ctx.store.appendRows(ctx.visitorId, "attempt_outcomes", outcomeRows);
    if (eventRows.length > 0) await ctx.store.appendRows(ctx.visitorId, "attempt_events", eventRows);
    return { ok: true };
  },

  async setCardTag(ctx, args) {
    const cardId = reqInt(args, "cardId", 0, 10_000_000);
    const subjRaw = args["subj"];
    if (subjRaw !== null && (typeof subjRaw !== "string" || !(SUBJ_KEYS as readonly string[]).includes(subjRaw))) {
      fail("subj must be a subject key or null");
    }
    await ctx.store.appendRows(ctx.visitorId, "card_tags", [
      { k: String(cardId), v: subjRaw === null ? null : (subjRaw as string) },
    ]);
    return { ok: true };
  },

  async markTheoryRead(ctx, args) {
    const cardId = reqInt(args, "cardId", 0, 10_000_000);
    const day = reqDay(args, "day");
    await ctx.store.appendRows(ctx.visitorId, "theory_read", [{ k: cardId }]);
    await dailyAdd(ctx, day, "theoryIds", cardId);
    return { ok: true };
  },

  async recordRandom(ctx, args) {
    // Counter-style (NOT idempotent — see store.ts caveat): each call
    // appends one attempt event and one daily counter row. An
    // offline-queue replay of a call the server already committed
    // double-counts it. All-time totals are derived from the event log
    // in readProgress, so no meta counter can be lost to a stale read.
    const correct = reqBool(args, "correct");
    const day = reqDay(args, "day");
    await ctx.store.appendRows(ctx.visitorId, "attempt_events", [
      { id: Date.now(), day, kind: "random", correct: correct ? 1 : 0 },
    ]);
    await ctx.store.appendRows(ctx.visitorId, "daily_activity", [{ t: "rand", day, c: correct ? 1 : 0 }]);
    return { ok: true };
  },

  /* ---- doubts ---- */

  async saveDoubtTurn(ctx, args) {
    const userText = reqStr(args, "userText", 2000);
    const answerHtml = reqStr(args, "answerHtml", 200000);
    // Ids are Date.now() ms; the merge caps the list at the last 40 on
    // read, so no read is needed here.
    const now = Date.now();
    await ctx.store.appendRows(ctx.visitorId, "doubt_messages", [
      { id: now, role: "u", text: userText },
      { id: now + 1, role: "a", html: answerHtml },
    ]);
    return { ok: true };
  },

  async clearDoubts(ctx) {
    await ctx.store.appendRows(ctx.visitorId, "doubt_messages", [{ __clear: 1 }]);
    return { ok: true };
  },

  /* ---- uploads ---- */

  async parseUpload(ctx, args) {
    void ctx;
    const filenameRaw = reqStr(args, "filename", 200);
    const dataBase64 = reqStr(args, "dataBase64", 15_000_000);
    const filename = filenameRaw.split(/[\\/]/).pop() ?? filenameRaw;
    const lower = filename.toLowerCase();
    const approxBytes = Math.floor((dataBase64.length * 3) / 4);
    if (approxBytes > MAX_UPLOAD_BYTES) {
      return { ok: false, error: `That file is over the 10 MB limit (${(approxBytes / 1048576).toFixed(1)} MB). Split it or export a smaller deck.` };
    }
    let outcome: { cards: ParsedCard[]; notes: ParsedNote[]; skipped: number; note: string; total?: number };
    let format: string;
    try {
      if (lower.endsWith(".csv") || lower.endsWith(".tsv")) {
        format = lower.endsWith(".tsv") ? "TSV" : "CSV";
        const text = Buffer.from(dataBase64, "base64").toString("utf8");
        outcome = parseCsvLike(text, filename);
      } else if (lower.endsWith(".txt") || lower.endsWith(".md")) {
        format = lower.endsWith(".md") ? "Markdown" : "Text";
        const text = Buffer.from(dataBase64, "base64").toString("utf8");
        outcome = parseTextLike(text, filename);
      } else if (lower.endsWith(".pdf")) {
        format = "PDF";
        const res = await extractPdfTextBytes(Buffer.from(dataBase64, "base64"));
        if (!res.ok || !res.text) {
          return { ok: false, error: res.error ?? "Could not extract text from this PDF." };
        }
        outcome = parsePdfText(res.text, filename);
      } else if (lower.endsWith(".apkg")) {
        format = "Anki deck";
        const res = await extractApkg(Buffer.from(dataBase64, "base64"));
        if (!res.ok || !res.notes) {
          return {
            ok: false,
            error:
              (res.error ?? "Could not read this .apkg file.") +
              " If it keeps failing, export the deck from Anki as a text file instead (File → Export → Notes in Plain Text) and upload that .txt/.csv — it imports the same notes.",
          };
        }
        if (res.notes.length === 0) {
          return {
            ok: false,
            error:
              `The package ${filename} opened, but it contains no notes — the deck appears to be empty. ` +
              "Check the deck has cards in Anki and export it again.",
          };
        }
        const deckName = (res.deckName ?? "").trim();
        const built = apkgToCards(res.notes, deckName);
        outcome = {
          cards: built.cards,
          notes: [],
          skipped: built.skipped,
          total: res.notes.length,
          note: deckName ? `Deck: ${deckName}` : "",
        };
      } else {
        return {
          ok: false,
          error: "That file type isn't supported. Upload a .csv, .tsv, .pdf, .txt, .md or Anki .apkg file.",
        };
      }
    } catch (e) {
      return {
        ok: false,
        error: `Something went wrong reading that file (${errReason(e)}). Check it opens normally and try again.`,
      };
    }
    if (!outcome.cards.length) {
      const skippedTxt =
        outcome.total != null
          ? `(${outcome.total} note${outcome.total === 1 ? "" : "s"} read, ${outcome.skipped} skipped)`
          : `(${outcome.skipped} row${outcome.skipped === 1 ? "" : "s"} skipped)`;
      const guidance =
        format === "Anki deck"
          ? "Every note in the deck was skipped: a note becomes a card only when it has text for the front (its first non-empty field) and something for the back — a later field, or the answer inside a cloze deletion. Notes whose content is a single field, or only an image, can't be imported. Exporting the deck from Anki as “Notes in Plain Text” and uploading that file shows the fields as columns, so you can see what each note holds."
          : format === "CSV" || format === "TSV"
            ? "For CSV/TSV the first column is the front of the card and the second column is the back — rows missing either are skipped."
            : "No readable sections or front/back blocks were found in it.";
      return {
        ok: false,
        error: `No cards could be read from ${filename} ${skippedTxt}. ${guidance}`,
      };
    }
    return {
      ok: true,
      format,
      skipped: outcome.skipped,
      total: outcome.total,
      note: outcome.note,
      cards: outcome.cards,
      notes: outcome.notes,
    };
  },

  async stageUploadChunk(ctx, args) {
    void ctx;
    const stageId = reqStr(args, "stageId", 64);
    if (!STAGE_ID_RE.test(stageId)) fail("stageId is not valid");
    const index = reqInt(args, "index", 0, 63);
    const dataBase64 = reqStr(args, "dataBase64", 1_500_000);
    const res = await stageChunk(stageId, index, Buffer.from(dataBase64, "base64"));
    if (!res.ok) return { ok: false, error: res.error ?? "Could not stage that part of the file." };
    return { ok: true };
  },

  async parseStagedUpload(ctx, args) {
    void ctx;
    const stageId = reqStr(args, "stageId", 64);
    if (!STAGE_ID_RE.test(stageId)) fail("stageId is not valid");
    const filenameRaw = reqStr(args, "filename", 200);
    const parts = reqInt(args, "parts", 1, 64);
    const filename = filenameRaw.split(/[\\/]/).pop() ?? filenameRaw;
    const lower = filename.toLowerCase();
    try {
      if (lower.endsWith(".apkg")) {
        let bytes: Uint8Array;
        try {
          bytes = await assembleStaged(stageId, parts);
        } catch {
          return { ok: false, error: "Some parts of the file never arrived — try the upload again." };
        }
        const dir = stageDir(stageId);
        const res = await extractApkg(bytes, dir ? { mediaDir: join(dir, "media") } : undefined);
        if (!res.ok || !res.notes) {
          return {
            ok: false,
            error:
              (res.error ?? "Could not read this .apkg file.") +
              " If it keeps failing, export the deck from Anki as a text file instead (File → Export → Notes in Plain Text) and upload that .txt/.csv — it imports the same notes.",
          };
        }
        if (res.notes.length === 0) {
          return {
            ok: false,
            error:
              `The package ${filename} opened, but it contains no notes — the deck appears to be empty. ` +
              "Check the deck has cards in Anki and export it again.",
          };
        }
        const deckName = (res.deckName ?? "").trim();
        const mediaByName = new Map((res.media ?? []).map((mm) => [mm.name, mm.file] as const));
        const built = apkgToCards(res.notes, deckName, mediaByName);
        if (!built.cards.length) {
          return {
            ok: false,
            error:
              `No cards could be read from ${filename} (${res.notes.length} notes read, ${built.skipped} skipped). ` +
              "A note becomes a card only when it has a front — text or a picture in its first field — and a back: a later field's text or picture, or the answer inside a cloze deletion.",
          };
        }
        const noteParts: string[] = [];
        if (deckName) noteParts.push(`Deck: ${deckName}`);
        if ((res.mediaMissing ?? 0) > 0) {
          noteParts.push(
            `${res.mediaMissing} picture${res.mediaMissing === 1 ? "" : "s"} referenced by the notes could not be read from the package and ${res.mediaMissing === 1 ? "was" : "were"} left out.`,
          );
        }
        return {
          ok: true,
          format: "Anki deck",
          skipped: built.skipped,
          total: res.notes.length,
          note: noteParts.join(" "),
          cards: built.cards,
          notes: [],
          stageId,
        };
      }
      if (lower.endsWith(".pdf")) {
        let bytes: Uint8Array;
        try {
          bytes = await assembleStaged(stageId, parts);
        } catch {
          return { ok: false, error: "Some parts of the file never arrived — try the upload again." };
        }
        const res = await extractPdfTextBytes(bytes);
        if (!res.ok || !res.text) {
          return { ok: false, error: res.error ?? "Could not extract text from this PDF." };
        }
        const outcome = parsePdfText(res.text, filename);
        await discardStaged(stageId).catch(() => undefined);
        if (!outcome.cards.length) {
          return {
            ok: false,
            error: `No cards could be read from ${filename} (${outcome.skipped} skipped). No readable sections or front/back blocks were found in it.`,
          };
        }
        return {
          ok: true,
          format: "PDF",
          skipped: outcome.skipped,
          note: outcome.note,
          cards: outcome.cards,
          notes: outcome.notes,
        };
      }
      return { ok: false, error: "Staged parsing is only for .apkg and .pdf files." };
    } catch (e) {
      return {
        ok: false,
        error: `Something went wrong reading that file (${errReason(e)}). Check it opens normally and try again.`,
      };
    }
  },

  async discardStagedUpload(ctx, args) {
    void ctx;
    const stageId = reqStr(args, "stageId", 64);
    if (!STAGE_ID_RE.test(stageId)) fail("stageId is not valid");
    await discardStaged(stageId).catch(() => undefined);
    return { ok: true };
  },

  async addUploadedCards(ctx, args) {
    const filenameRaw = reqStr(args, "filename", 200);
    const cardsRaw = reqArr(args, "cards");
    if (cardsRaw.length < 1 || cardsRaw.length > MAX_UPLOAD_CARDS) {
      fail(`cards must have 1–${MAX_UPLOAD_CARDS} entries`);
    }
    const notesRaw = args["notes"] == null ? [] : reqArr(args, "notes");
    if (notesRaw.length > 600) fail("notes must have at most 600 entries");
    const stageIdRaw = args["stageId"];
    const stageId =
      typeof stageIdRaw === "string" && stageIdRaw.length > 0 ? stageIdRaw : undefined;
    if (stageId && !STAGE_ID_RE.test(stageId)) fail("stageId is not valid");
    const filename = filenameRaw.split(/[\\/]/).pop() ?? filenameRaw;

    const cards: ParsedCard[] = cardsRaw.map((c) => {
      const o = c as Record<string, unknown>;
      if (typeof o !== "object" || o === null) fail("each card must be an object");
      if (o["kind"] !== "flash" && o["kind"] !== "theory") fail("card kind must be flash or theory");
      for (const k of ["front", "back", "theory"]) {
        if (typeof o[k] !== "string" || (o[k] as string).length > 30000) fail(`card ${k} must be a string up to 30000 chars`);
      }
      if (typeof o["subj"] !== "string" || typeof o["subjName"] !== "string") fail("card subj/subjName must be strings");
      return {
        kind: o["kind"] as "flash" | "theory",
        front: o["front"] as string,
        back: o["back"] as string,
        theory: o["theory"] as string,
        subj: o["subj"] as string,
        subjName: o["subjName"] as string,
        frontImgs: Array.isArray(o["frontImgs"]) ? (o["frontImgs"] as string[]) : undefined,
        backImgs: Array.isArray(o["backImgs"]) ? (o["backImgs"] as string[]) : undefined,
      };
    });
    const notes: ParsedNote[] = notesRaw.map((n) => {
      const o = n as Record<string, unknown>;
      if (typeof o !== "object" || o === null) fail("each note must be an object");
      return {
        heading: typeof o["heading"] === "string" ? o["heading"] : "",
        body: typeof o["body"] === "string" ? o["body"] : "",
        subj: typeof o["subj"] === "string" ? o["subj"] : "Uploaded",
      };
    });

    // Pictures referenced by the preview live in the staging area;
    // fetch each distinct one once and store it as an owned blob, so
    // the card rows only ever carry blob keys.
    const blobKeyByFile = new Map<string, string>();
    if (stageId) {
      const wanted = new Set<string>();
      for (const c of cards) {
        for (const f of c.frontImgs ?? []) wanted.add(f);
        for (const f of c.backImgs ?? []) wanted.add(f);
      }
      for (const f of wanted) {
        try {
          const res = await readStagedMedia(stageId, f);
          if (res) {
            const key = `upl-media/${stageId}/${f}`;
            await ctx.store.putBlob(key, res.data, res.contentType);
            blobKeyByFile.set(f, key);
          }
        } catch {
          /* the card keeps its text; one lost picture must not fail the import */
        }
      }
    }
    const toKeys = (files?: string[]): string[] =>
      (files ?? []).map((f) => blobKeyByFile.get(f)).filter((k): k is string => !!k);

    interface UploadedCardRow {
      id: number;
      kind: string;
      front: string;
      back: string;
      theory: string;
      subj: string;
      subjName: string;
      sourceFile: string;
      frontImgs: string[];
      backImgs: string[];
    }
    interface UploadedNoteRow {
      id: number;
      sourceFile: string;
      subj: string;
      heading: string;
      body: string;
    }
    const cardRows = await ctx.store.getTable<UploadedCardRow[]>(ctx.visitorId, "uploaded_cards");
    let id = nextId(cardRows);
    const newCardRows: UploadedCardRow[] = [];
    for (const c of cards) {
      newCardRows.push({
        id: id++,
        kind: c.kind,
        front: c.front,
        back: c.back,
        theory: c.theory,
        subj: c.subj,
        subjName: c.subjName,
        sourceFile: filename,
        frontImgs: toKeys(c.frontImgs),
        backImgs: toKeys(c.backImgs),
      });
    }
    // Pure-append merge: the read above only allocates ids; even a
    // stale read cannot lose rows (duplicate ids are harmless here).
    await ctx.store.appendRows(ctx.visitorId, "uploaded_cards", newCardRows);
    if (notes.length) {
      const noteRows = await ctx.store.getTable<UploadedNoteRow[]>(ctx.visitorId, "uploaded_notes");
      let nid = nextId(noteRows);
      const newNoteRows: UploadedNoteRow[] = [];
      for (const n of notes) {
        newNoteRows.push({ id: nid++, sourceFile: filename, subj: n.subj, heading: n.heading, body: n.body });
      }
      await ctx.store.appendRows(ctx.visitorId, "uploaded_notes", newNoteRows);
    }
    if (stageId) {
      await discardStaged(stageId).catch(() => undefined);
    }
    return { ok: true, added: cards.length };
  },

  async getUploaded(ctx) {
    const cardRows = await ctx.store.getTable<
      {
        id: number;
        kind: string;
        front: string;
        back: string;
        theory: string;
        subj: string;
        subjName: string;
        sourceFile: string;
        frontImgs: string[] | string;
        backImgs: string[] | string;
      }[]
    >(ctx.visitorId, "uploaded_cards");
    const noteRows = await ctx.store.getTable<
      { id: number; sourceFile: string; subj: string; heading: string; body: string }[]
    >(ctx.visitorId, "uploaded_notes");
    const counts = new Map<string, number>();
    for (const r of cardRows) counts.set(r.sourceFile, (counts.get(r.sourceFile) ?? 0) + 1);
    const cards = await Promise.all(
      [...cardRows]
        .sort((a, b) => a.id - b.id)
        .map(async (r) => {
          const toUrls = async (keys: string[] | string): Promise<string[]> => {
            const list = parseBlobKeys(keys);
            const urls = await Promise.all(list.map((k) => ctx.store.getBlobUrl(k).catch(() => "")));
            return urls.filter((u) => u.length > 0);
          };
          return {
            id: r.id,
            kind: r.kind,
            front: r.front,
            back: r.back,
            theory: r.theory,
            subj: r.subj,
            subjName: r.subjName,
            sourceFile: r.sourceFile,
            frontImgUrls: await toUrls(r.frontImgs),
            backImgUrls: await toUrls(r.backImgs),
          };
        }),
    );
    return {
      cards,
      notes: [...noteRows]
        .sort((a, b) => a.id - b.id)
        .map((r) => ({ f: r.sourceFile, k: r.subj, h: r.heading, t: r.body })),
      files: [...counts.entries()].map(([name, count]) => ({ name, count })),
    };
  },

  async deleteUploadedFile(ctx, args) {
    const filename = reqStr(args, "filename", 200);
    const cardRows = await ctx.store.getTable<
      { id: number; sourceFile: string; frontImgs: string[] | string; backImgs: string[] | string }[]
    >(ctx.visitorId, "uploaded_cards");
    const blobKeys = cardRows
      .filter((r) => r.sourceFile === filename)
      .flatMap((r) => [...parseBlobKeys(r.frontImgs), ...parseBlobKeys(r.backImgs)]);
    // A delete marker removes every row with this sourceFile seen so
    // far; rows appended later (a re-upload) survive.
    await ctx.store.appendRows(ctx.visitorId, "uploaded_cards", [{ __delfile: filename }]);
    await ctx.store.appendRows(ctx.visitorId, "uploaded_notes", [{ __delfile: filename }]);
    for (const k of blobKeys) {
      await ctx.store.deleteBlob(k).catch(() => undefined);
    }
    return { ok: true };
  },
};

/* ================= Made Easy re-attempt =================
   Questions and answers only — never solutions. Scoring +2 / −0.66 / 0.
   Attempts are per-visitor; tests/questions are shared content. */

Object.assign(handlers, {
  async meSeed(ctx: ActionContext) {
    return seedMeContent(ctx.store);
  },

  async meHome(ctx: ActionContext) {
    const testRows = await ctx.store.getContent<MeTestRow[]>("me_tests");
    if (testRows.length === 0) {
      return { seeded: false, series: "", validTill: "", tests: [], attempts: [] };
    }
    const questionRows = await ctx.store.getContent<MeQuestionRow[]>("me_questions");
    const attemptRows = await ctx.store.getTable<MeAttemptRow[]>(ctx.visitorId, "me_attempts");
    const testById = new Map(testRows.map((t) => [t.id, t]));
    // Wrong / wrong+skipped counts come ONLY from this visitor's own
    // submitted attempts on this site — never from the original
    // portal attempt (origStatus). A fresh visitor sees 0 for both
    // and no re-attempt set until they have submitted an attempt.
    const answerRows = await ctx.store.getTable<MeAttemptAnswerRow[]>(ctx.visitorId, "me_attempt_answers");
    const qById = new Map(questionRows.map((q) => [q.id, q]));
    const ownCounts = (testId: number): { wrong: number; wrongSkipped: number; hasSubmitted: boolean } => {
      const submitted = attemptRows
        .filter((a) => a.testId === testId && a.status === "submitted")
        .sort((a, b) => b.id - a.id);
      const latest = submitted[0];
      if (!latest) return { wrong: 0, wrongSkipped: 0, hasSubmitted: false };
      let wrong = 0;
      let wrongSkipped = 0;
      for (const a of answerRows) {
        if (a.attemptId !== latest.id) continue;
        const q = qById.get(a.questionId);
        if (!q) continue;
        if (a.selected == null) wrongSkipped += 1;
        else if (a.selected !== q.correctAnswer) {
          wrong += 1;
          wrongSkipped += 1;
        }
      }
      return { wrong, wrongSkipped, hasSubmitted: true };
    };
    const tests = [...testRows]
      .sort((a, b) => a.id - b.id)
      .map((t) => {
        const own = ownCounts(t.id);
        const inProgress = attemptRows.find((a) => a.testId === t.id && a.status === "in_progress");
        return {
          id: t.id,
          slug: t.slug,
          title: t.title,
          section: t.section,
          totalQuestions: t.totalQuestions,
          durationMins: t.durationMins,
          maxScore: t.maxScore,
          wrongCount: own.wrong,
          wrongSkippedCount: own.wrongSkipped,
          hasSubmittedAttempt: own.hasSubmitted,
          inProgressAttemptId: inProgress ? inProgress.id : null,
        };
      });
    return {
      seeded: true,
      series: testRows[0]?.series ?? "",
      validTill: testRows[0]?.validTill ?? "",
      tests,
      attempts: [...attemptRows]
        .sort((a, b) => b.id - a.id)
        .map((a) => meToAttemptSummary(a, testById)),
    };
  },

  async meStartAttempt(ctx: ActionContext, args: Args) {
    const testSlug = reqStr(args, "testSlug", 120);
    const mode = reqEnum(args, "mode", ["full", "wrong", "wrong_skipped"]);
    const testRows = await ctx.store.getContent<MeTestRow[]>("me_tests");
    const test = testRows.find((t) => t.slug === testSlug);
    if (!test) throw new Error("Unknown test");
    const allQuestions = (await ctx.store.getContent<MeQuestionRow[]>("me_questions"))
      .filter((q) => q.testId === test.id)
      .sort((a, b) => a.number - b.number);
    // "Wrong only" / "Wrong + skipped" re-attempt the questions THIS
    // visitor got wrong (or wrong/skipped) in their own latest
    // submitted attempt on this site — never the original portal
    // attempt's wrong set (origStatus is not read here at all).
    let picked = allQuestions;
    if (mode !== "full") {
      const attempts0 = await ctx.store.getTable<MeAttemptRow[]>(ctx.visitorId, "me_attempts");
      const latest = attempts0
        .filter((a) => a.testId === test.id && a.status === "submitted")
        .sort((a, b) => b.id - a.id)[0];
      if (!latest) throw new Error("No questions in this set");
      const qById0 = new Map(allQuestions.map((q) => [q.id, q]));
      const latestAnswers = (await ctx.store.getTable<MeAttemptAnswerRow[]>(ctx.visitorId, "me_attempt_answers"))
        .filter((a) => a.attemptId === latest.id);
      const ids = new Set<number>();
      for (const a of latestAnswers) {
        const q = qById0.get(a.questionId);
        if (!q) continue;
        if (a.selected == null) {
          if (mode === "wrong_skipped") ids.add(a.questionId);
        } else if (a.selected !== q.correctAnswer) {
          ids.add(a.questionId);
        }
      }
      picked = allQuestions.filter((q) => ids.has(q.id));
    }
    if (picked.length === 0) throw new Error("No questions in this set");
    const durationSecs = Math.round((test.durationMins * 60 * picked.length) / test.totalQuestions);
    const attempts = await ctx.store.getTable<MeAttemptRow[]>(ctx.visitorId, "me_attempts");
    const attemptId = nextId(attempts);
    await ctx.store.appendRows(ctx.visitorId, "me_attempts", [
      {
        id: attemptId,
        testId: test.id,
        mode,
        questionCount: picked.length,
        durationSecs,
        status: "in_progress",
        startedAt: Date.now(),
        submittedAt: null,
        score: null,
        correctCount: null,
        incorrectCount: null,
        skippedCount: null,
        timeUsedSecs: null,
      },
    ]);
    const answers = await ctx.store.getTable<MeAttemptAnswerRow[]>(ctx.visitorId, "me_attempt_answers");
    let aid = nextId(answers);
    const newAnswers: MeAttemptAnswerRow[] = [];
    for (const q of picked) {
      newAnswers.push({ id: aid++, attemptId, questionId: q.id, selected: null, markedReview: 0, timeSpentSecs: 0 });
    }
    // Keyed-upsert merge: the read above only allocates ids; a stale
    // read cannot lose rows.
    await ctx.store.appendRows(ctx.visitorId, "me_attempt_answers", newAnswers);
    return { attemptId, questionCount: picked.length };
  },

  async meGetAttempt(ctx: ActionContext, args: Args) {
    const attemptId = reqInt(args, "attemptId", 1, 10_000_000);
    const attempt = await findRowWithRetry<MeAttemptRow>(ctx, "me_attempts", (rows) =>
      rows.find((a) => a.id === attemptId),
    );
    if (!attempt) throw new Error("Attempt not found");
    if (attempt.status !== "in_progress") throw new Error("Attempt already submitted");
    const testById = await meLoadTestMap(ctx);
    const answers = await readAttemptAnswers(ctx, attempt);
    const questionRows = (await ctx.store.getContent<MeQuestionRow[]>("me_questions"))
      .filter((q) => q.testId === attempt.testId)
      .sort((a, b) => a.number - b.number);
    const qById = new Map(questionRows.map((q) => [q.id, q]));
    const elapsed = Math.floor((Date.now() - attempt.startedAt) / 1000);
    return {
      attemptId: attempt.id,
      testTitle: testById.get(attempt.testId)?.title ?? "",
      mode: attempt.mode,
      durationSecs: attempt.durationSecs,
      secondsLeft: Math.max(0, attempt.durationSecs - elapsed),
      questions: answers
        .map((a) => {
          const q = qById.get(a.questionId);
          if (!q) return null;
          return {
            questionId: q.id,
            number: q.number,
            questionText: q.questionText,
            options: JSON.parse(q.optionsJson) as Record<string, string>,
            selected: a.selected,
            markedReview: a.markedReview === 1,
            timeSpentSecs: a.timeSpentSecs,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x != null)
        .sort((a, b) => a.number - b.number),
    };
  },

  async meSaveAnswer(ctx: ActionContext, args: Args) {
    const attemptId = reqInt(args, "attemptId", 1, 10_000_000);
    const questionId = reqInt(args, "questionId", 1, 10_000_000);
    const selectedRaw = args["selected"];
    if (
      selectedRaw !== null &&
      (typeof selectedRaw !== "string" || !["A", "B", "C", "D"].includes(selectedRaw))
    ) {
      fail('selected must be "A", "B", "C", "D" or null');
    }
    const markedReview = reqBool(args, "markedReview");
    const timeSpentSecs = reqInt(args, "timeSpentSecs", 0, 86400);
    const attempt = await findRowWithRetry<MeAttemptRow>(ctx, "me_attempts", (rows) =>
      rows.find((a) => a.id === attemptId),
    );
    if (attempt?.status !== "in_progress") {
      throw new Error("Attempt is not in progress");
    }
    const target = await findRowWithRetry<MeAttemptAnswerRow>(ctx, "me_attempt_answers", (rows) =>
      rows.find((a) => a.attemptId === attemptId && a.questionId === questionId),
    );
    if (!target) throw new Error("Answer row not found");
    // Full version row keyed by (attemptId, questionId): the keyed-upsert
    // merge replaces the previous version, so no read-modify-write.
    await ctx.store.appendRows(ctx.visitorId, "me_attempt_answers", [
      {
        id: target.id,
        attemptId,
        questionId,
        selected: selectedRaw as string | null,
        markedReview: markedReview ? 1 : 0,
        timeSpentSecs,
      },
    ]);
    return { ok: true };
  },

  async meSubmitAttempt(ctx: ActionContext, args: Args) {
    const attemptId = reqInt(args, "attemptId", 1, 10_000_000);
    const timeUsedSecs = reqInt(args, "timeUsedSecs", 0, 86400);
    const attempt = await findRowWithRetry<MeAttemptRow>(ctx, "me_attempts", (rows) =>
      rows.find((a) => a.id === attemptId),
    );
    if (!attempt) throw new Error("Attempt not found");
    if (attempt.status !== "in_progress") throw new Error("Attempt already submitted");
    const answers = await readAttemptAnswers(ctx, attempt);
    const questionRows = await ctx.store.getContent<MeQuestionRow[]>("me_questions");
    const qById = new Map(questionRows.map((q) => [q.id, q]));
    let correct = 0;
    let incorrect = 0;
    let skipped = 0;
    for (const a of answers) {
      const q = qById.get(a.questionId);
      if (!q || a.selected == null) skipped++;
      else if (a.selected === q.correctAnswer) correct++;
      else incorrect++;
    }
    const score = Math.round((correct * 2 - incorrect * 0.66) * 100) / 100;
    // Full version row for the attempt (keyed by id): replaces the
    // in-progress version on merge.
    await ctx.store.appendRows(ctx.visitorId, "me_attempts", [
      {
        ...attempt,
        status: "submitted",
        submittedAt: Date.now(),
        score,
        correctCount: correct,
        incorrectCount: incorrect,
        skippedCount: skipped,
        timeUsedSecs,
      },
    ]);
    return {
      attemptId: attempt.id,
      score,
      maxScore: attempt.questionCount * 2,
      correctCount: correct,
      incorrectCount: incorrect,
      skippedCount: skipped,
    };
  },

  async meAbandonAttempt(ctx: ActionContext, args: Args) {
    const attemptId = reqInt(args, "attemptId", 1, 10_000_000);
    // Tombstones: the merge deletes the attempt's answers and the
    // attempt row itself; no read-modify-write.
    await ctx.store.appendRows(ctx.visitorId, "me_attempt_answers", [{ __delattempt: 1, attemptId }]);
    await ctx.store.appendRows(ctx.visitorId, "me_attempts", [{ id: attemptId, __del: 1 }]);
    return { ok: true };
  },

  async meGetResults(ctx: ActionContext, args: Args) {
    const attemptId = reqInt(args, "attemptId", 1, 10_000_000);
    const attempt = await findRowWithRetry<MeAttemptRow>(ctx, "me_attempts", (rows) =>
      rows.find((a) => a.id === attemptId),
    );
    if (!attempt) throw new Error("Attempt not found");
    if (attempt.status !== "submitted") throw new Error("Attempt not submitted yet");
    const testById = await meLoadTestMap(ctx);
    const answers = await readAttemptAnswers(ctx, attempt);
    const questionRows = (await ctx.store.getContent<MeQuestionRow[]>("me_questions"))
      .filter((q) => q.testId === attempt.testId);
    const qById = new Map(questionRows.map((q) => [q.id, q]));
    const items = answers
      .map((a) => {
        const q = qById.get(a.questionId);
        if (!q) return null;
        const outcome: "correct" | "incorrect" | "skipped" =
          a.selected == null ? "skipped" : a.selected === q.correctAnswer ? "correct" : "incorrect";
        return {
          questionId: q.id,
          number: q.number,
          questionText: q.questionText,
          options: JSON.parse(q.optionsJson) as Record<string, string>,
          correctAnswer: q.correctAnswer,
          selected: a.selected,
          outcome,
          origMarked: q.origMarked,
          origStatus: q.origStatus,
          timeSpentSecs: a.timeSpentSecs,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x != null)
      .sort((a, b) => a.number - b.number);
    return { attempt: meToAttemptSummary(attempt, testById), items };
  },

  async meGetAnalytics(ctx: ActionContext, args: Args) {
    const attemptId = reqInt(args, "attemptId", 1, 10_000_000);
    const attempts = await ctx.store.getTable<MeAttemptRow[]>(ctx.visitorId, "me_attempts");
    const attempt = attempts.find((a) => a.id === attemptId);
    if (!attempt) throw new Error("Attempt not found");
    if (attempt.status !== "submitted") throw new Error("Attempt not submitted yet");
    const testById = await meLoadTestMap(ctx);
    const answers = (await ctx.store.getTable<MeAttemptAnswerRow[]>(ctx.visitorId, "me_attempt_answers"))
      .filter((a) => a.attemptId === attempt.id);
    const questionRows = (await ctx.store.getContent<MeQuestionRow[]>("me_questions"))
      .filter((q) => q.testId === attempt.testId);
    const qById = new Map(questionRows.map((q) => [q.id, q]));
    const items = answers
      .map((a) => {
        const q = qById.get(a.questionId);
        if (!q) return null;
        const outcome: "correct" | "incorrect" | "skipped" =
          a.selected == null ? "skipped" : a.selected === q.correctAnswer ? "correct" : "incorrect";
        return { questionId: q.id, number: q.number, outcome, timeSpentSecs: a.timeSpentSecs };
      })
      .filter((x): x is NonNullable<typeof x> => x != null)
      .sort((a, b) => a.number - b.number);
    const siblings = [...attempts]
      .filter((s) => s.testId === attempt.testId && s.status === "submitted")
      .sort((a, b) => b.id - a.id);
    return {
      attempt: meToAttemptSummary(attempt, testById),
      durationSecs: attempt.durationSecs,
      items,
      history: siblings.map((s) => meToAttemptSummary(s, testById)),
    };
  },

  /* ---- notes PDFs ---- */

  async notesHome(ctx: ActionContext) {
    const rows = await ctx.store.getContent<NotesPdfRow[]>("notes_pdfs");
    const notes = await Promise.all(
      [...rows]
        .sort((a, b) => a.id - b.id)
        .map(async (r) => ({
          id: r.id,
          subj: r.subj,
          title: r.title,
          filename: r.filename,
          pages: r.pages,
          sizeBytes: r.sizeBytes,
          url: await ctx.store.getBlobUrl(r.blobKey).catch(() => ""),
        })),
    );
    return { seeded: rows.length > 0, notes };
  },

  async notesSeed(ctx: ActionContext) {
    const pdfDir = await findNotesPdfDir();
    const res = await seedNotesPdfs(ctx.store, pdfDir);
    return { ok: true, imported: res.imported, total: res.total, missing: res.missing };
  },
});

/* ================= AI assistant (agentChat) =================
   Three jobs: answer a doubt, generate one practice question, and
   make a change the user asks for (theme, design, colours, planner,
   daily subjects, breaks, marking/re-tagging a card). Change
   requests are handled FIRST by the deterministic parser in
   lib/changes.ts — with or without an LLM key — and, when a key is
   configured, the model may also make changes through the
   make_site_change tool in api/lib/agent.ts. Destructive actions
   (deleting an uploaded file, clearing the conversation) need
   explicit confirmation in the same conversation; resetting stats
   or deleting cards is refused outright. Same system-prompt/scope
   rules as the source otherwise (RECON §1.9).
   With an LLM key: OpenAI-compatible chat completion, structured
   {reply, question} in generate mode, tool-calling in answer mode,
   90 s timeout; web search (Tavily-compatible) only in answer mode,
   only when web_access_pref is on, only with a search key. Without
   a key: notes-only retrieval answer composed from the
   client-supplied evidence (no invented content), saying plainly
   that the assistant is in notes-only mode until a key is
   configured; question generation falls back to template-based
   generation from the evidence (theory/formulas/data/codes — the
   randomq.ts style: distractors are other real values from the same
   evidence, never invented). Never calls a provider without a key. */

interface AgentEvidence {
  found: boolean;
  theoryCard: {
    id: number;
    title: string;
    subjName: string;
    keyPoints: string;
    trap: string;
    uploaded: boolean;
    sourceFile: string;
  } | null;
  chunks: { f: string; h: string; t: string }[];
  formulas: { eq: string; sym: string; card: string }[];
  data: { item: string; val: string; card: string }[];
  codes: { code: string; title: string; card: string }[];
  related: { id: number; label: string }[];
}

function normaliseEvidence(raw: unknown): AgentEvidence {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  const tc = o["theoryCard"] as Record<string, unknown> | null;
  return {
    found: o["found"] === true,
    theoryCard:
      tc && typeof tc === "object"
        ? {
            id: typeof tc["id"] === "number" ? tc["id"] : 0,
            title: str(tc["title"], 200),
            subjName: str(tc["subjName"], 80),
            keyPoints: str(tc["keyPoints"], 3000),
            trap: str(tc["trap"], 1200),
            uploaded: tc["uploaded"] === true,
            sourceFile: str(tc["sourceFile"], 160),
          }
        : null,
    chunks: arr(o["chunks"]).slice(0, 3).map((c) => {
      const r = c as Record<string, unknown>;
      return { f: str(r["f"], 120), h: str(r["h"], 200), t: str(r["t"], 1600) };
    }),
    formulas: arr(o["formulas"]).slice(0, 5).map((c) => {
      const r = c as Record<string, unknown>;
      return { eq: str(r["eq"], 300), sym: str(r["sym"], 300), card: str(r["card"], 200) };
    }),
    data: arr(o["data"]).slice(0, 5).map((c) => {
      const r = c as Record<string, unknown>;
      return { item: str(r["item"], 300), val: str(r["val"], 300), card: str(r["card"], 200) };
    }),
    codes: arr(o["codes"]).slice(0, 5).map((c) => {
      const r = c as Record<string, unknown>;
      return { code: str(r["code"], 80), title: str(r["title"], 300), card: str(r["card"], 200) };
    }),
    related: arr(o["related"]).slice(0, 6).map((c) => {
      const r = c as Record<string, unknown>;
      return { id: typeof r["id"] === "number" ? r["id"] : 0, label: str(r["label"], 200) };
    }),
  };
}

function evidenceLines(ev: AgentEvidence): string[] {
  const lines: string[] = [`found: ${ev.found}`];
  if (ev.theoryCard) {
    lines.push(
      `Theory card: "${ev.theoryCard.title}" (${ev.theoryCard.subjName})${ev.theoryCard.uploaded ? ` — from the uploaded file ${ev.theoryCard.sourceFile}` : ""}`,
      `Key points: ${ev.theoryCard.keyPoints}`,
    );
    if (ev.theoryCard.trap) lines.push(`Trap note (what PYQs test): ${ev.theoryCard.trap}`);
  }
  for (const f of ev.formulas) lines.push(`Formula: ${f.eq}${f.sym ? ` — ${f.sym}` : ""} [theory card "${f.card}"]`);
  for (const d of ev.data) lines.push(`Data: ${d.item} — ${d.val} [theory card "${d.card}"]`);
  for (const cd of ev.codes) lines.push(`IS code: ${cd.code} — ${cd.title} [theory card "${cd.card}"]`);
  for (const ch of ev.chunks) lines.push(`Notes section [${ch.f} — ${ch.h}]: ${ch.t}`);
  for (const r of ev.related) lines.push(`Related question: ${r.label}`);
  return lines;
}

function sourceLine(ev: AgentEvidence, webTitles: string[]): string {
  const parts: string[] = [];
  if (ev.theoryCard) parts.push(`theory card "${ev.theoryCard.title}"`);
  for (const ch of ev.chunks) parts.push(`${ch.f} — ${ch.h}`);
  for (const t of webTitles) parts.push(`web: ${t}`);
  return parts.length ? `Source: ${parts.join("; ")}.` : "Source: your notes.";
}

const NOTES_ONLY_NOTE =
  "Note: the AI assistant is running in notes-only mode until an LLM key is configured — this answer comes only from your notes, not from a language model or the web.";

/** Template-based question from the evidence (no LLM): the correct
 *  value plus three distractors drawn from other real values of the
 *  same kind in the evidence. Returns null when the evidence cannot
 *  supply four distinct options. */
function templateQuestion(ev: AgentEvidence): {
  stem: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  cite: string;
} | null {
  const distinct = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
  const shuffle = <T,>(xs: T[]): T[] => {
    const a = [...xs];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j] as T, a[i] as T];
    }
    return a;
  };
  const cardTitle = ev.theoryCard?.title ?? "";
  const cite = cardTitle ? `Theory card "${cardTitle}"` : ev.chunks[0] ? `${ev.chunks[0].f} — ${ev.chunks[0].h}` : "Your notes";
  type Cand = { stem: string; correct: string; distract: string[]; explanation: string };
  const cands: Cand[] = [];
  for (const f of ev.formulas) {
    const others = distinct(ev.formulas.filter((x) => x.eq !== f.eq).map((x) => x.eq));
    if (others.length >= 3) {
      cands.push({
        stem: `Which of the following is a correct relation from the theory card "${cardTitle || f.card}"?`,
        correct: f.eq,
        distract: others,
        explanation: f.sym ? `Where ${f.sym}.` : `As given on the theory card "${f.card}".`,
      });
    }
  }
  for (const d of ev.data) {
    const others = distinct(ev.data.filter((x) => x.val !== d.val).map((x) => x.val));
    if (others.length >= 3) {
      cands.push({
        stem: `Which of the following correctly states ${d.item ? `the ${d.item}` : "this value from the notes"}?`,
        correct: d.val,
        distract: others,
        explanation: d.item ? `That is the notes' entry for ${d.item}.` : "",
      });
    }
  }
  for (const cd of ev.codes) {
    const others = distinct(ev.codes.filter((x) => x.code !== cd.code).map((x) => x.code));
    if (others.length >= 3) {
      cands.push({
        stem: `Which code covers: ${cd.title || cd.code}?`,
        correct: cd.code,
        distract: others,
        explanation: `${cd.code} — ${cd.title}.`,
      });
    }
  }
  if (!cands.length) return null;
  const pick = cands[Math.floor(Math.random() * cands.length)] as Cand;
  const options = shuffle([pick.correct, ...shuffle(pick.distract).slice(0, 3)]);
  return {
    stem: pick.stem,
    options,
    correctIndex: options.indexOf(pick.correct),
    explanation: pick.explanation,
    cite,
  };
}

function notesOnlyReply(
  mode: "answer" | "generate",
  ev: AgentEvidence,
): { reply: string; question: ReturnType<typeof templateQuestion> } {
  if (mode === "generate") {
    const q = templateQuestion(ev);
    if (!q) {
      return {
        reply:
          `${NOTES_ONLY_NOTE}\n\nI can't build a fair question from the notes evidence for this topic — there aren't enough distinct values in the evidence to make four options. Try asking about a theory card that lists formulas, data values or IS codes.` +
          `\n${sourceLine(ev, [])}`,
        question: null,
      };
    }
    return {
      reply:
        `${NOTES_ONLY_NOTE}\n\nHere is a practice question built from your notes (no model involved — the options are real values from the same evidence).` +
        `\n${sourceLine(ev, [])}`,
      question: q,
    };
  }
  // Answer mode, notes only.
  const hasAnything =
    ev.found && (ev.theoryCard != null || ev.chunks.length > 0 || ev.formulas.length > 0 || ev.data.length > 0 || ev.codes.length > 0);
  if (!hasAnything) {
    const closest =
      ev.theoryCard?.title ??
      ev.chunks[0]?.h ??
      (ev.related[0] ? `the related question "${ev.related[0].label}"` : null);
    return {
      reply:
        `${NOTES_ONLY_NOTE}\n\nThis topic isn't covered in your notes${closest ? ` — the closest topic the evidence covers is ${closest}` : ""}. If you upload notes on it, or an LLM key is configured later, I can answer it then.` +
        `\n${sourceLine(ev, [])}`,
      question: null,
    };
  }
  const parts: string[] = [NOTES_ONLY_NOTE, ""];
  if (ev.theoryCard) {
    parts.push(`**${ev.theoryCard.title}** (${ev.theoryCard.subjName})`);
    if (ev.theoryCard.keyPoints) parts.push(ev.theoryCard.keyPoints);
    if (ev.theoryCard.trap) parts.push(`What PYQs test: ${ev.theoryCard.trap}`);
  }
  for (const f of ev.formulas) parts.push(`Formula: ${f.eq}${f.sym ? ` — ${f.sym}` : ""}`);
  for (const d of ev.data) parts.push(`${d.item} — ${d.val}`);
  for (const cd of ev.codes) parts.push(`${cd.code} — ${cd.title}`);
  for (const ch of ev.chunks) parts.push(`From ${ch.f} — ${ch.h}: ${ch.t}`);
  parts.push(sourceLine(ev, []));
  return { reply: parts.join("\n\n").slice(0, 6000), question: null };
}

handlers["agentChat"] = async (ctx, args) => {
  const message = reqStr(args, "message", 2000);
  const mode = reqEnum(args, "mode", ["answer", "generate"]) as "answer" | "generate";
  const ev = normaliseEvidence(args["evidence"]);
  const historyRaw = Array.isArray(args["history"]) ? (args["history"] as unknown[]) : [];
  if (historyRaw.length > 8) fail("history must have at most 8 entries");
  const history = historyRaw.map((h) => {
    const o = h as Record<string, unknown>;
    if (o["role"] !== "u" && o["role"] !== "a") fail("history role must be u or a");
    if (typeof o["text"] !== "string" || (o["text"] as string).length > 1200) {
      fail("history text must be a string up to 1200 chars");
    }
    return { role: o["role"] as "u" | "a", text: o["text"] as string };
  });

  const meta = await readMeta(ctx);
  const webOn = mode === "answer" && meta["web_access_pref"] !== "off";

  // Change requests first: the deterministic parser handles the
  // requests users actually phrase, with or without an LLM key,
  // before any doubt answering. It executes through the same
  // handlers, on this visitor's state only.
  const dayRaw = typeof args["day"] === "string" ? (args["day"] as string) : "";
  const day = /^\d{4}-\d{2}-\d{2}$/.test(dayRaw) ? dayRaw : new Date().toISOString().slice(0, 10);
  const ccRaw = args["currentCard"];
  const ccObj = (ccRaw && typeof ccRaw === "object" ? ccRaw : {}) as Record<string, unknown>;
  const currentCard: ChangeCardContext | null =
    typeof ccObj["id"] === "number"
      ? {
          id: ccObj["id"] as number,
          kind: typeof ccObj["kind"] === "string" ? (ccObj["kind"] as string) : "",
          subjName: typeof ccObj["subjName"] === "string" ? (ccObj["subjName"] as string) : "",
          title: typeof ccObj["title"] === "string" ? (ccObj["title"] as string).slice(0, 200) : "",
        }
      : null;
  const change = await tryChangeIntent(message, {
    today: day,
    currentCard,
    history,
    exec: (action, aargs) => dispatchAction(ctx.store, ctx.visitorId, action, aargs as Args),
  });
  if (change.handled) {
    return { reply: change.reply, question: null, webSources: [], changed: change.changed };
  }

  // No LLM key: notes-only, always (and question generation from
  // templates). Never call a provider without a key.
  if (!llmConfigured()) {
    const out = notesOnlyReply(mode, ev);
    return { reply: out.reply, question: out.question, webSources: [], changed: false };
  }

  // With a key: web search only in answer mode, only when the user
  // left web access on, only when a search key exists.
  const webLines: string[] = [];
  const webSources: { title: string; url: string }[] = [];
  if (webOn && searchConfigured()) {
    try {
      const query = message.length < 80 ? `${message} civil engineering` : message;
      const results = await callWebSearch(query);
      const seen = new Set<string>();
      for (const r of results) {
        if (webSources.length >= 5) break;
        const dedupeKey = r.url.replace(/\/(amp\/?)?$/, "").toLowerCase();
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        webSources.push({ title: r.title, url: r.url });
        webLines.push(`Web result "${r.title}" (${r.url}): ${r.snippet}`);
      }
    } catch {
      // Search unavailable — fall through with notes evidence only.
    }
  }

  const evLines = evidenceLines(ev);
  const historyLines = history
    .map((h) => `${h.role === "u" ? "User" : "Assistant"}: ${h.text}`)
    .join("\n");
  const system =
    "You are the AI assistant inside the user's ESE Civil flashcards app. You do three jobs and nothing else: " +
    "(1) answer doubts and explain topics, (2) generate new practice questions from the user's notes, and " +
    "(3) make changes the user asks for, through the make_site_change tool — theme, design, palette, colour scheme, fluid colours, planner view, daily subjects, web answers, breaks, marking a card, or re-tagging a card. " +
    "You never navigate the app, never start study sets, and never report on the user's plan, progress, marks or schedule — if asked for any of that, say briefly that you only answer doubts, generate questions and make changes.\n\n" +
    "For job (3): when the user's message asks for a change, call make_site_change with the right action and args instead of just describing it, and say plainly in your reply what you changed. " +
    "If the user asks for something destructive — deleting an uploaded file, clearing the conversation, resetting progress or deleting cards — do NOT call the tool: ask them to confirm in words first (name the file or the thing), and only proceed when they confirm. " +
    "For 'this card' requests, use the current card in the prompt context; if there is no current card, say you need them to open the card first and tap “Ask about this”.\n\n" +
    "Your sources, in order of trust:\n" +
    "- The NOTES EVIDENCE in the prompt — the user's own notes. This is the primary source: when it covers the topic, answer from it.\n" +
    (webLines.length > 0
      ? "- The WEB EVIDENCE in the prompt — live web search results the user has permitted you to use. Use it when the notes don't cover the topic, or to supply a standard value or code detail the notes lack. Use ONLY the results listed there: never bring in other outside knowledge from memory, and never invent a URL, a source name or a figure that isn't in the evidence.\n"
      : "- Nothing beyond the notes evidence: if it does not cover the topic, say so plainly.\n") +
    "Hard rules:\n" +
    "- Never guess. If neither the notes evidence" +
    (webLines.length > 0 ? " nor the web evidence" : "") +
    " covers the topic (found is false, or the passages don't address it), say plainly that it isn't covered" +
    (webLines.length > 0 ? " in their notes or in the web results" : " in their notes") +
    " and name the closest topic the evidence does cover.\n" +
    "- Mode 'answer': set question to null and answer in reply. Make clear which source each part came from: when any part of the answer comes from the web, say so in the answer itself (for example, start that part with \"From the web:\"). " +
    "Finish with a line starting \"Source:\" naming the theory card title and/or notes file and section used, and/or the titles of the web results used.\n" +
    "- Mode 'generate': create ONE new ESE-style multiple-choice question testing only facts in the notes evidence. It must be a new question, not a copy of any related question in the evidence. " +
    "Put a one-sentence introduction in reply, and the question itself in the question field: a clear stem, exactly four distinct options, correctIndex = the index (0-3) of the one correct option, " +
    "a short explanation of why that option is correct grounded in the evidence, and cite naming the theory card / notes section it was built from. " +
    "If the evidence is not enough to build a fair question, set question to null and say so in reply.\n" +
    "- Write plain text only in reply: no HTML, no markdown tables, no headings. Short paragraphs, **bold** for key terms. Keep answers tight — at most about 180 words unless the user asks for more detail.";

  const prompt = [
    `MODE: ${mode}`,
    `TODAY: ${day}`,
    ...(currentCard
      ? [
          `CURRENT CARD (the card the user is looking at): id ${currentCard.id}, kind ${currentCard.kind || "?"}, subject ${currentCard.subjName || "?"}, title "${currentCard.title || ""}".`,
        ]
      : []),
    "",
    "NOTES EVIDENCE retrieved for this message (primary source):",
    evLines.join("\n"),
    ...(webLines.length > 0
      ? ["", "WEB EVIDENCE from a live search (permitted by the user):", webLines.join("\n")]
      : []),
    "",
    "RECENT CONVERSATION:",
    historyLines || "(none)",
    "",
    "USER MESSAGE:",
    message,
  ].join("\n");

  // Answer mode with a key: the model may also make changes through
  // the tool. Tool calls execute here, on this visitor's state, and
  // the reply says plainly what changed (changed: true, so the
  // client refreshes the progress query). A tool call that fails
  // validation throws — the whole request falls back to notes-only
  // rather than half-applying a change, and the failure is visible
  // in the reply instead of silent.
  if (mode === "answer") {
    try {
      const model = await callLlmWithTools(system, prompt);
      const executed: string[] = [];
      for (const tc of model.toolCalls) {
        if (tc.name !== "make_site_change") continue;
        const action = tc.arguments["action"];
        const aargs = tc.arguments["args"];
        if (typeof action !== "string" || !(CHANGE_TOOL_ACTIONS as readonly string[]).includes(action)) continue;
        if (!aargs || typeof aargs !== "object") continue;
        // Fill in day/card context the model omitted.
        const filled: Record<string, unknown> = { ...(aargs as Record<string, unknown>) };
        if ((action === "setMark" || action === "markTheoryRead" || action === "setDailySubjects") && typeof filled["day"] !== "string") {
          filled["day"] = day;
        }
        if ((action === "setMark" || action === "setCardTag" || action === "markTheoryRead") && typeof filled["cardId"] !== "number" && currentCard) {
          filled["cardId"] = currentCard.id;
        }
        if (action === "setMark" && typeof filled["isTheory"] !== "boolean" && currentCard) {
          filled["isTheory"] = currentCard.kind === "theory";
        }
        await dispatchAction(ctx.store, ctx.visitorId, action, filled as Args);
        executed.push(describeChange(action, filled));
      }
      if (executed.length) {
        const doneLine = `Done — ${executed.join(" ")}`;
        const reply = model.reply.trim() ? `${model.reply.trim()}\n\n${doneLine}` : doneLine;
        return { reply: reply.slice(0, 6000), question: null, webSources, changed: true };
      }
      return { reply: model.reply.trim().slice(0, 6000), question: null, webSources, changed: false };
    } catch {
      const out = notesOnlyReply(mode, ev);
      return {
        reply: `The language model could not be reached just now, so here is the notes-only answer instead.\n\n${out.reply}`,
        question: out.question,
        webSources,
        changed: false,
      };
    }
  }

  try {
    const model = await callLlm(system, prompt);
    const reply = model.reply.trim().slice(0, 6000);
    let question: {
      stem: string;
      options: string[];
      correctIndex: number;
      explanation: string;
      cite: string;
    } | null = null;
    if (mode === "generate" && model.question) {
      const q = model.question;
      const options = q.options.map((o) => o.trim().slice(0, 600));
      if (
        q.stem.trim() &&
        options.length === 4 &&
        options.every((o) => o.length > 0) &&
        new Set(options.map((o) => o.toLowerCase())).size === 4 &&
        q.explanation.trim()
      ) {
        question = {
          stem: q.stem.trim().slice(0, 1500),
          options,
          correctIndex: q.correctIndex,
          explanation: q.explanation.trim().slice(0, 1500),
          cite: q.cite.trim().slice(0, 300),
        };
      }
    }
    return { reply, question, webSources, changed: false };
  } catch {
    // The model call failed — fall back to notes-only rather than
    // failing the doubt, and say so.
    const out = notesOnlyReply(mode, ev);
    return {
      reply: `The language model could not be reached just now, so here is the notes-only answer instead.\n\n${out.reply}`,
      question: out.question,
      webSources,
      changed: false,
    };
  }
};

/* ================= dispatch + HTTP handler ================= */

/** Dispatch one action (used by the HTTP handler and by the local
 *  test harness). Throws on unknown actions / invalid args. */
export async function dispatchAction(
  store: Store,
  visitorId: string,
  action: string,
  args: Args,
): Promise<unknown> {
  const handler = handlers[action];
  if (!handler) throw new Error(`Unknown action: ${action}`);
  return handler({ store, visitorId }, args ?? {});
}

export function listActions(): string[] {
  return Object.keys(handlers).sort();
}

async function readJsonBody(req: any): Promise<unknown> {
  if (req.body != null) {
    if (typeof req.body === "string") return JSON.parse(req.body);
    return req.body;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk as Uint8Array));
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

/** Vercel Node serverless function: POST /api/actions. */
export default async function handler(req: any, res: any): Promise<void> {
  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "Method not allowed" });
    return;
  }
  let visitorId = "";
  const header = req.headers?.["x-visitor-id"];
  if (typeof header === "string" && header.trim() && isSafeVisitorId(header.trim())) {
    visitorId = header.trim();
  }
  if (!visitorId) {
    visitorId = randomUUID();
  }
  res.setHeader("x-visitor-id", visitorId);
  let body: any;
  try {
    body = await readJsonBody(req);
  } catch {
    res.status(400).json({ ok: false, error: "Request body must be valid JSON" });
    return;
  }
  const action = typeof body?.action === "string" ? body.action : "";
  const args = (body?.args && typeof body.args === "object" ? body.args : {}) as Args;
  if (!action) {
    res.status(400).json({ ok: false, error: "Missing action" });
    return;
  }
  try {
    const result = await dispatchAction(defaultStore, visitorId, action, args);
    res.status(200).json(result);
  } catch (e) {
    // Thrown errors (Made Easy not-found / wrong-state, invalid args,
    // unknown action) come back as { ok: false, error } with HTTP 400.
    res.status(400).json({ ok: false, error: errReason(e) || "Action failed" });
  }
}
