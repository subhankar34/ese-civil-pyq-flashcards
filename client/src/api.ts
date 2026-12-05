// Typed RPC client for the Vercel build.
//
// The source deck talked to the Hatch platform through the SDK's
// typed action client; here the same `{ action, args }` shape is
// POSTed as JSON to `/api/actions` with plain `fetch`. Response
// shapes are declared locally in this file
// (mirroring the server's action contract in RECON §1) so the client
// keeps its typed `api.getProgress(...)` calls with no server import.
//
// Per-visitor identity (BUILD_SPEC): the client generates a random
// UUID v4 on first visit, stores it in localStorage under
// `eseVisitorId`, and sends it on EVERY call as the `x-visitor-id`
// header. If a response carries `x-visitor-id` and none is stored
// yet, it is stored. Identity is per browser/device; clearing site
// data starts a fresh identity. It is an unguessable id, not a login.
//
// Errors: a server-answered failure throws `ActionError` with a
// non-zero `status` (the HTTP status, or 200 when the server answered
// with an `{ ok: false, error }` payload); a network failure, or a
// response whose outcome cannot be read, throws with `status === 0`.
// App's offline queue keys off exactly that distinction — a
// non-zero status is a refusal that must NOT be queued, a zero
// status means the outcome is unknown and the mutation IS queued
// for replay (see lib/offline.ts for the known double-count caveat
// on counter-style actions).

export const VISITOR_ID_KEY = "eseVisitorId";

let memoryVisitorId: string | null = null;

function newVisitorId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return (
      "v-" +
      Date.now().toString(36) +
      "-" +
      Math.random().toString(36).slice(2, 14) +
      Math.random().toString(36).slice(2, 14)
    );
  }
}

/** This visitor's id, generating and persisting one on first use. */
export function getVisitorId(): string {
  if (memoryVisitorId) return memoryVisitorId;
  try {
    const stored = window.localStorage.getItem(VISITOR_ID_KEY);
    if (stored) {
      memoryVisitorId = stored;
      return stored;
    }
    const id = newVisitorId();
    try {
      window.localStorage.setItem(VISITOR_ID_KEY, id);
    } catch {
      /* storage unavailable — keep the id in memory for this visit */
    }
    memoryVisitorId = id;
    return id;
  } catch {
    if (!memoryVisitorId) memoryVisitorId = newVisitorId();
    return memoryVisitorId;
  }
}

function storeVisitorId(id: string): void {
  memoryVisitorId = id;
  try {
    window.localStorage.setItem(VISITOR_ID_KEY, id);
  } catch {
    /* storage unavailable — the in-memory id still applies */
  }
}

/** An error from one action call. `status === 0` means the call never
 *  got an answer (network failure, unreadable response) — the outcome
 *  is unknown. Any other status means the server answered and refused
 *  the call. */
export class ActionError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ActionError";
    this.status = status;
  }
}

async function callAction(action: string, args: Record<string, unknown>): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch("/api/actions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-visitor-id": getVisitorId(),
      },
      body: JSON.stringify({ action, args }),
    });
  } catch (e) {
    // No answer at all — the outcome is unknown (status 0).
    throw new ActionError(
      e instanceof Error ? e.message : "Network error",
      0,
    );
  }
  const returnedId = res.headers.get("x-visitor-id");
  if (returnedId && !memoryVisitorId) storeVisitorId(returnedId);
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    // The server answered but the payload cannot be read — treat the
    // outcome as unknown, exactly like a network failure.
    throw new ActionError(`Unreadable response from ${action}`, 0);
  }
  if (!res.ok) {
    const message =
      data && typeof data === "object" && "error" in data && typeof data.error === "string"
        ? data.error
        : `Request failed (${res.status})`;
    throw new ActionError(message, res.status);
  }
  if (
    data &&
    typeof data === "object" &&
    "ok" in data &&
    (data as { ok?: unknown }).ok === false
  ) {
    const message =
      "error" in data && typeof data.error === "string" ? data.error : "Request failed";
    // The server answered with a refusal — non-zero status so the
    // caller knows not to queue a replay.
    throw new ActionError(message, res.status || 200);
  }
  return data;
}

/* ---------------- response shapes (mirror the API contract) ---------------- */

export type MarkValue = "got" | "shaky";

export interface DayCounts {
  day: string;
  a: number;
  c: number;
}

export interface ProgressData {
  marks: Record<string, MarkValue>;
  theoryRead: number[];
  rand: { a: number; c: number };
  today: {
    day: string;
    theoryIds: number[];
    questionIds: number[];
    randAnswered: number;
    randCorrect: number;
  };
  attemptDays: DayCounts[];
  attemptEventDays: DayCounts[];
  attemptEventDaysPyq: DayCounts[];
  attemptEventDaysRandom: DayCounts[];
  recentDays: { day: string; theoryIds: number[]; questionIds: number[] }[];
  todayMarks: Record<string, MarkValue>;
  passes: Record<string, number>;
  tags: Record<string, string>;
  planStart: string;
  doubts: { r: "u" | "a"; t?: string; h?: string }[];
  theme: "light" | "dark" | "system";
  design: "classic" | "dashboard";
  palette:
    | "spectrum" | "teal" | "indigo" | "forest" | "sand" | "rose"
    | "slate" | "aurora" | "sunset" | "lagoon" | "orchid";
  cscheme: "spectrum" | "cream" | "mint" | "sky" | "rose" | "sand" | "slate";
  fluidAccent: string;
  fluidAccent2: string;
  fluidRecents: string[];
  planRange: "daywise" | "weekwise" | "fortnight" | "monthwise";
  progMetric: "cards" | "questions" | "qattempted" | "theory" | "accuracy" | "attempts";
  webAccess: boolean;
  leavesToday: number;
  leavesWeek: number;
  leavesWeekDays: { day: string; count: number }[];
  breakUntil: number;
  dailySubjects: string[];
  dailySubjectsDay: string;
}

export interface LeavesData {
  leavesToday: number;
  leavesWeek: number;
  leavesWeekDays: { day: string; count: number }[];
}

export interface BreakData {
  breakUntil: number;
}

export interface OkData {
  ok: true;
}

export interface AgentEvidence {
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

export interface GeneratedQuestion {
  stem: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  cite: string;
}

export interface AgentChatData {
  reply: string;
  question: GeneratedQuestion | null;
  webSources: { title: string; url: string }[];
  /** True when the assistant executed a change (theme, mark, tag,
   *  daily subjects, …) — the client refreshes progress then. */
  changed?: boolean;
}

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

export interface ParseUploadData {
  ok: boolean;
  error?: string;
  format?: string;
  skipped?: number;
  total?: number;
  note?: string;
  cards?: ParsedCard[];
  notes?: ParsedNote[];
  stageId?: string;
}

export interface UploadedCardRow {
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

export interface GetUploadedData {
  cards: UploadedCardRow[];
  notes: { f: string; k: string; h: string; t: string }[];
  files: { name: string; count: number }[];
}

export interface NotesHomeData {
  seeded: boolean;
  notes: {
    id: number;
    subj: string;
    title: string;
    filename: string;
    pages: number;
    sizeBytes: number;
    url: string;
  }[];
}

export interface MeTestSummary {
  id: number;
  slug: string;
  title: string;
  section: string;
  totalQuestions: number;
  durationMins: number;
  maxScore: number;
  wrongCount: number;
  wrongSkippedCount: number;
  /** True once this visitor has submitted an attempt for the test.
   *  The Wrong only / Wrong + skipped cards are hidden until then;
   *  wrongCount / wrongSkippedCount come from the visitor's own
   *  latest submitted attempt, never the original portal attempt. */
  hasSubmittedAttempt: boolean;
  inProgressAttemptId: number | null;
}

export interface MeAttemptSummary {
  id: number;
  testSlug: string;
  testTitle: string;
  mode: string;
  questionCount: number;
  status: string;
  startedAt: string;
  submittedAt: string | null;
  score: number | null;
  correctCount: number | null;
  incorrectCount: number | null;
  skippedCount: number | null;
  timeUsedSecs: number | null;
}

export interface MeHomeData {
  seeded: boolean;
  series: string;
  validTill: string;
  tests: MeTestSummary[];
  attempts: MeAttemptSummary[];
}

export interface MeAttemptQuestion {
  questionId: number;
  number: number;
  questionText: string;
  options: Record<string, string>;
  selected: string | null;
  markedReview: boolean;
  timeSpentSecs: number;
}

export interface MeGetAttemptData {
  attemptId: number;
  testTitle: string;
  mode: string;
  durationSecs: number;
  secondsLeft: number;
  questions: MeAttemptQuestion[];
}

export interface MeResultItem {
  questionId: number;
  number: number;
  questionText: string;
  options: Record<string, string>;
  correctAnswer: string;
  selected: string | null;
  outcome: "correct" | "incorrect" | "skipped";
  origMarked: string | null;
  origStatus: "Correct" | "Incorrect" | "Skipped";
  timeSpentSecs: number;
}

export interface MeGetResultsData {
  attempt: MeAttemptSummary;
  items: MeResultItem[];
}

export interface MeGetAnalyticsData {
  attempt: MeAttemptSummary;
  durationSecs: number;
  items: {
    questionId: number;
    number: number;
    outcome: "correct" | "incorrect" | "skipped";
    timeSpentSecs: number;
  }[];
  history: MeAttemptSummary[];
}

/** The action contract: every action the client calls, with its
 *  request args and response. `migrateProgress` is deliberately
 *  absent — the Vercel site starts fresh, so the legacy
 *  localStorage import has nothing to import. */
export interface ActionMap {
  getProgress: { request: { today: string }; response: ProgressData };
  setTheme: { request: { theme: "light" | "dark" | "system" }; response: OkData };
  setDesign: { request: { design: "classic" | "dashboard" }; response: OkData };
  setPalette: {
    request: {
      palette:
        | "spectrum" | "teal" | "indigo" | "forest" | "sand" | "rose"
        | "slate" | "aurora" | "sunset" | "lagoon" | "orchid";
    };
    response: OkData;
  };
  setFluidColor: { request: { accent: string; accent2?: string }; response: OkData };
  setCscheme: {
    request: { cscheme: "spectrum" | "cream" | "mint" | "sky" | "rose" | "sand" | "slate" };
    response: OkData;
  };
  setWebAccess: { request: { on: boolean }; response: OkData };
  setPlanRange: {
    request: { planRange: "daywise" | "weekwise" | "fortnight" | "monthwise" };
    response: OkData;
  };
  setProgMetric: {
    request: {
      progMetric: "cards" | "questions" | "qattempted" | "theory" | "accuracy" | "attempts";
    };
    response: OkData;
  };
  setDailySubjects: { request: { day: string; subjects: string[] }; response: OkData };
  recordLeave: { request: { day: string }; response: LeavesData };
  startBreak: { request: { minutes: number }; response: BreakData };
  endBreak: { request: Record<string, never>; response: BreakData };
  setMark: {
    request: {
      cardId: number;
      mark: MarkValue | null;
      day: string;
      isTheory: boolean;
      attempt?: boolean;
    };
    response: OkData;
  };
  setCardTag: { request: { cardId: number; subj: string | null }; response: OkData };
  markTheoryRead: { request: { cardId: number; day: string }; response: OkData };
  recordRandom: { request: { correct: boolean; day: string }; response: OkData };
  saveDoubtTurn: { request: { userText: string; answerHtml: string }; response: OkData };
  clearDoubts: { request: Record<string, never>; response: OkData };
  parseUpload: { request: { filename: string; dataBase64: string }; response: ParseUploadData };
  stageUploadChunk: {
    request: { stageId: string; index: number; dataBase64: string };
    response: { ok: boolean; error?: string };
  };
  parseStagedUpload: {
    request: { stageId: string; filename: string; parts: number };
    response: ParseUploadData;
  };
  discardStagedUpload: { request: { stageId: string }; response: OkData };
  addUploadedCards: {
    request: { filename: string; cards: ParsedCard[]; notes?: ParsedNote[]; stageId?: string };
    response: { ok: true; added: number };
  };
  getUploaded: { request: Record<string, never>; response: GetUploadedData };
  deleteUploadedFile: { request: { filename: string }; response: OkData };
  meSeed: { request: Record<string, never>; response: { seeded: boolean; questionCount: number } };
  meHome: { request: Record<string, never>; response: MeHomeData };
  meStartAttempt: {
    request: { testSlug: string; mode: "full" | "wrong" | "wrong_skipped" };
    response: { attemptId: number; questionCount: number };
  };
  meGetAttempt: { request: { attemptId: number }; response: MeGetAttemptData };
  meSaveAnswer: {
    request: {
      attemptId: number;
      questionId: number;
      selected: "A" | "B" | "C" | "D" | null;
      markedReview: boolean;
      timeSpentSecs: number;
    };
    response: OkData;
  };
  meSubmitAttempt: {
    request: { attemptId: number; timeUsedSecs: number };
    response: {
      attemptId: number;
      score: number;
      maxScore: number;
      correctCount: number;
      incorrectCount: number;
      skippedCount: number;
    };
  };
  meAbandonAttempt: { request: { attemptId: number }; response: OkData };
  meGetResults: { request: { attemptId: number }; response: MeGetResultsData };
  meGetAnalytics: { request: { attemptId: number }; response: MeGetAnalyticsData };
  agentChat: {
    request: {
      message: string;
      mode: "answer" | "generate";
      evidence: AgentEvidence;
      history: { role: "u" | "a"; text: string }[];
      /** The card the user is looking at, if the assistant was opened
       *  from it — the server uses it for "this card" changes. */
      currentCard?: { id: number; kind: string; subjName: string; title: string } | null;
      /** Today's date (YYYY-MM-DD) for day-scoped changes. */
      day?: string;
    };
    response: AgentChatData;
  };
  notesHome: { request: Record<string, never>; response: NotesHomeData };
  notesSeed: {
    request: Record<string, never>;
    response: { ok: true; imported: number; total: number; missing: string[] };
  };
}

export type ApiRequest<_T, K extends keyof ActionMap> = ActionMap[K]["request"];
export type ApiResponse<_T, K extends keyof ActionMap> = ActionMap[K]["response"];

export type ApiClient = {
  [K in keyof ActionMap]: (
    args: ActionMap[K]["request"],
  ) => Promise<ActionMap[K]["response"]>;
};

/** The typed client: `api.getProgress({ today })` POSTs
 *  `{ action: "getProgress", args: { today } }` to `/api/actions`
 *  and returns the typed response. */
export const api: ApiClient = new Proxy({} as ApiClient, {
  get(_target, prop: string) {
    return (args: Record<string, unknown>) =>
      callAction(prop, args) as Promise<unknown>;
  },
}) as ApiClient;
