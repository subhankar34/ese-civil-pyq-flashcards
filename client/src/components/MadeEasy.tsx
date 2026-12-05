// Made Easy section: the full re-attempt experience from the standalone
// Made Easy Re-attempt site, integrated into the deck and restyled to the
// deck's warm cream bento design. Both submitted tests (Test-23 GS &
// Engineering Aptitude, Test-24 Engineering Discipline) with the three
// re-attempt sets (full / wrong only / wrong + skipped), timed attempts
// at portal pace with +2/−0.66 marking, countdown auto-submit, question
// palette, mark-for-review, exit/resume, per-question review and the
// analytics page.
//
// Integrated copy = questions and answers ONLY: the review shows the
// question, the user's pick, the original portal pick and the correct
// answer. No solutions or explanations are stored or shown here — they
// exist only in the standalone re-attempt site.

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "../api";
import { netAccuracyValue, type ClassicSchemePref, type DesignPref } from "../lib/progress";
import { FluidColorToggle } from "./FluidColorToggle";
import { ClassicSchemeToggle } from "./ClassicSchemeToggle";
import { DashboardNav } from "./DashboardBar";

type MeHome = ApiResponse<typeof api, "meHome">;
type MeTest = MeHome["tests"][number];
type MeAttemptData = ApiResponse<typeof api, "meGetAttempt">;
type MeResults = ApiResponse<typeof api, "meGetResults">;
type MeResultItem = MeResults["items"][number];
type MeAnalytics = ApiResponse<typeof api, "meGetAnalytics">;
type MeAnalyticsItem = MeAnalytics["items"][number];

type Mode = "full" | "wrong" | "wrong_skipped";
type MeView =
  | { name: "home" }
  | { name: "attempt"; attemptId: number }
  | { name: "results"; attemptId: number; openQuestionId?: number }
  | { name: "analytics"; attemptId: number };

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

function fmtClock(totalSecs: number): string {
  const s = Math.max(0, Math.floor(totalSecs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function modeLabel(mode: string): string {
  if (mode === "full") return "Full test";
  if (mode === "wrong") return "Wrong only";
  return "Wrong + skipped";
}

function modeCount(test: MeTest, mode: Mode): number {
  if (mode === "full") return test.totalQuestions;
  if (mode === "wrong") return test.wrongCount;
  return test.wrongSkippedCount;
}

function modeDuration(test: MeTest, mode: Mode): number {
  return Math.round((test.durationMins * modeCount(test, mode)) / test.totalQuestions);
}

const CARD = "rounded-[22px] bg-[var(--card)] shadow-[var(--cardshadow)]";
const BTN_PRIMARY =
  "rounded-full bg-[var(--ink)] px-5 py-2.5 text-sm font-semibold text-[var(--onink)] disabled:opacity-50";
const BTN_GHOST =
  "rounded-full border-[1.5px] border-[rgba(var(--ink-rgb),0.25)] bg-[var(--card)] px-4 py-2 text-sm font-semibold text-[var(--ink)] disabled:opacity-40";

// ---------------------------------------------------------------------------
// Section shell
// ---------------------------------------------------------------------------

export function MadeEasyView({
  home,
  homeLoading,
  designPref,
  cschemePref,
  fluidAccent,
  fluidAccent2,
  fluidRecents,
  onCscheme,
  onFluidColor,
  onPreviewFluidColor,
  onCover,
  onAttemptActive,
}: {
  home: MeHome | undefined;
  homeLoading: boolean;
  designPref: DesignPref;
  cschemePref: ClassicSchemePref;
  fluidAccent: string;
  fluidAccent2: string;
  fluidRecents: string[];
  onCscheme: (s: ClassicSchemePref) => void;
  onFluidColor: (accent: string, accent2?: string) => void;
  onPreviewFluidColor: (pair: { accent: string; accent2: string } | null) => void;
  onCover: () => void;
  /** Reports whether a live timed attempt is on screen, so the app
   *  can hide its floating assistant widget (the attempt's sticky
   *  action bar owns the bottom edge). */
  onAttemptActive?: (active: boolean) => void;
}) {
  const [view, setView] = useState<MeView>({ name: "home" });

  useEffect(() => {
    onAttemptActive?.(view.name === "attempt");
  }, [view.name, onAttemptActive]);
  const queryClient = useQueryClient();

  const goHome = () => {
    void queryClient.invalidateQueries({ queryKey: ["me-home"] });
    setView({ name: "home" });
  };

  return (
    <main aria-label="Made Easy re-attempts">
      {view.name === "attempt" ? (
        <MeAttemptView
          attemptId={view.attemptId}
          onExit={goHome}
          onSubmitted={(attemptId) => setView({ name: "results", attemptId })}
        />
      ) : (
        <>
          {designPref === "dashboard" && (
            <DashboardNav
              top
              label="Dashboard sections"
              items={[
                { key: "cover", label: "Overview", onClick: onCover },
                { key: "madeeasy", label: "Made Easy", active: true },
              ]}
            />
          )}
          <div className="flex flex-wrap items-center gap-3 pt-5">
            <button type="button" className={BTN_GHOST} onClick={onCover}>
              ← Cover
            </button>
            <div className="min-w-0 flex-1">
              <div
                className="me-eyebrow text-[0.66rem] font-semibold uppercase"
                style={{ fontFamily: "var(--mono)", letterSpacing: "0.18em" }}
              >
                Made Easy · ESE 2027 Online Test Series — Civil
              </div>
              <h2 className="me-title text-2xl font-semibold tracking-tight">Re-attempt your submitted tests</h2>
            </div>
            {designPref === "dashboard" ? (
              <FluidColorToggle
                value={fluidAccent}
                value2={fluidAccent2}
                recents={fluidRecents}
                onCommit={onFluidColor}
                onClear={() => onFluidColor("")}
                onPreview={onPreviewFluidColor}
              />
            ) : (
              <ClassicSchemeToggle value={cschemePref} onChange={onCscheme} />
            )}
          </div>

          {view.name === "home" && (
            <MeHomeView
              home={home}
              loading={homeLoading}
              onStart={(attemptId) => setView({ name: "attempt", attemptId })}
              onResults={(attemptId) => setView({ name: "results", attemptId })}
              onAnalytics={(attemptId) => setView({ name: "analytics", attemptId })}
            />
          )}
          {view.name === "results" && (
            <MeResultsView
              attemptId={view.attemptId}
              initialOpenId={view.openQuestionId ?? null}
              onBack={goHome}
              onAnalytics={(attemptId) => setView({ name: "analytics", attemptId })}
            />
          )}
          {view.name === "analytics" && (
            <MeAnalyticsView
              attemptId={view.attemptId}
              onBack={goHome}
              onOpenAttempt={(attemptId) => setView({ name: "analytics", attemptId })}
              onReview={(attemptId, questionId) =>
                setView({ name: "results", attemptId, openQuestionId: questionId })
              }
            />
          )}
        </>
      )}
    </main>
  );
}

// ---------------------------------------------------------------------------
// Home: the two test cards + re-attempt history
// ---------------------------------------------------------------------------

function MeHomeView({
  home,
  loading,
  onStart,
  onResults,
  onAnalytics,
}: {
  home: MeHome | undefined;
  loading: boolean;
  onStart: (attemptId: number) => void;
  onResults: (attemptId: number) => void;
  onAnalytics: (attemptId: number) => void;
}) {
  if (loading || !home) {
    return (
      <div className="empty" style={{ marginTop: 22 }}>
        <b>Loading your Made Easy tests…</b>
      </div>
    );
  }
  if (!home.seeded) {
    return (
      <div className="empty" style={{ marginTop: 22 }}>
        <b>Importing your questions…</b>
        <br />
        The 250 questions from your two submitted tests are being added.
      </div>
    );
  }

  const submitted = home.attempts.filter((a) => a.status === "submitted");
  const validTill = new Date(`${home.validTill}T00:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  return (
    <>
      <p className="me-intro mt-3 max-w-[68ch] text-[0.95rem] leading-relaxed">
        {home.series} · series valid till {validTill}. Same questions, same marking
        (+2 correct · −0.66 wrong · 0 skipped), timed at the portal's pace. The review
        shows your pick, your original portal pick and the correct answer — this
        section carries questions and answers only, no solutions.
      </p>

      <div className="mt-5 grid items-start gap-4 lg:grid-cols-2">
        {home.tests.map((t) => (
          <MeTestCard key={t.slug} test={t} onStart={onStart} />
        ))}
      </div>

      {submitted.length > 0 && (
        <section className={`${CARD} mt-6 p-5`} aria-label="Re-attempt history">
          <div className="flex items-baseline gap-3">
            <h3 className="text-lg font-semibold">Re-attempt history</h3>
            <span className="text-sm text-[var(--ink-dim)]">
              {submitted.length} {submitted.length === 1 ? "attempt" : "attempts"}
            </span>
          </div>
          <ul className="mt-2 divide-y divide-[rgba(var(--ink-rgb),0.1)]">
            {submitted.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">
                    {a.testTitle.split(":")[0]} · {modeLabel(a.mode)}
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--ink-dim)]">
                    {fmtDate(a.startedAt)} · {a.questionCount} questions
                    {a.timeUsedSecs != null && ` · ${fmtClock(a.timeUsedSecs)} used`}
                  </p>
                </div>
                <p className="font-mono text-xs text-[var(--ink-dim)]" style={{ fontFamily: "var(--mono)" }}>
                  {a.correctCount}✓ {a.incorrectCount}✗ {a.skippedCount}–
                </p>
                <button
                  type="button"
                  onClick={() => onAnalytics(a.id)}
                  className="rounded-full px-3 py-1.5 text-sm font-semibold text-[var(--lavdeep)]"
                >
                  Analytics
                </button>
                <button type="button" onClick={() => onResults(a.id)} className={BTN_GHOST}>
                  View Result
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function MeTestCard({
  test,
  onStart,
}: {
  test: MeTest;
  onStart: (attemptId: number) => void;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>("wrong");
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const start = useMutation({
    mutationFn: async () => await api.meStartAttempt({ testSlug: test.slug, mode }),
    onSuccess: (r) => onStart(r.attemptId),
  });
  const abandon = useMutation({
    mutationFn: async (attemptId: number) => await api.meAbandonAttempt({ attemptId }),
    onSuccess: () => {
      setConfirmingDiscard(false);
      void queryClient.invalidateQueries({ queryKey: ["me-home"] });
    },
  });

  const modes: { key: Mode; label: string }[] = [
    { key: "full", label: "Full test" },
    { key: "wrong", label: "Wrong only" },
    { key: "wrong_skipped", label: "Wrong + skipped" },
  ];

  return (
    <section className={`${CARD} overflow-hidden`} aria-label={test.title}>
      <div className="bg-[var(--lavsoft)] px-5 py-4">
        <div
          className="text-[0.64rem] font-semibold uppercase"
          style={{ fontFamily: "var(--mono)", letterSpacing: "0.16em", color: "var(--ink-dim)" }}
        >
          {test.section}
        </div>
        <h3 className="mt-1 text-[1.05rem] font-semibold leading-snug">{test.title}</h3>
      </div>
      <div className="p-5">
        <p className="text-sm text-[var(--ink-dim)]">
          {test.totalQuestions} questions · {test.durationMins} min · marking +2 / −0.66
        </p>

        {test.inProgressAttemptId != null ? (
          <div className="mt-4 space-y-2">
            <button
              type="button"
              onClick={() => onStart(test.inProgressAttemptId as number)}
              className={`${BTN_PRIMARY} w-full`}
            >
              Resume re-attempt
            </button>
            {confirmingDiscard ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => abandon.mutate(test.inProgressAttemptId as number)}
                  className="flex-1 rounded-full border-[1.5px] border-[var(--bad)] px-3 py-2 text-sm font-medium text-[var(--bad)]"
                >
                  Yes, discard it
                </button>
                <button type="button" onClick={() => setConfirmingDiscard(false)} className={`${BTN_GHOST} flex-1`}>
                  Keep it
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingDiscard(true)}
                className="w-full px-3 py-1.5 text-sm text-[var(--ink-dim)] underline underline-offset-2"
              >
                Discard it and start over
              </button>
            )}
          </div>
        ) : (
          <div className="mt-4">
            <p
              className="text-[0.68rem] font-semibold uppercase"
              style={{ fontFamily: "var(--mono)", letterSpacing: "0.14em", color: "var(--ink-dim)" }}
            >
              Choose re-attempt set
            </p>
            <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label={`Re-attempt set for ${test.title}`}>
              {modes.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  role="radio"
                  aria-checked={mode === m.key}
                  onClick={() => setMode(m.key)}
                  className={`rounded-2xl border-[1.5px] px-2.5 py-2.5 text-left ${
                    mode === m.key
                      ? "border-[var(--ink)] bg-[var(--lavsoft)]"
                      : "border-[rgba(var(--ink-rgb),0.18)] bg-[var(--card)]"
                  }`}
                >
                  <span className="block text-sm font-semibold leading-tight">{m.label}</span>
                  <span className="mt-1 block text-[11px] text-[var(--ink-dim)]" style={{ fontFamily: "var(--mono)" }}>
                    {modeCount(test, m.key)} Q · {modeDuration(test, m.key)} min
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={start.isPending}
              onClick={() => start.mutate()}
              className={`${BTN_PRIMARY} mt-3 w-full`}
            >
              {start.isPending
                ? "Starting…"
                : `Start re-attempt · ${modeCount(test, mode)} questions · ${modeDuration(test, mode)} min`}
            </button>
            {start.error && (
              <p className="mt-2 text-sm text-[var(--bad)]">Could not start: {String(start.error)}</p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Attempt runner — timed, palette, mark-for-review, exit/resume
// ---------------------------------------------------------------------------

type LocalAnswer = {
  selected: string | null;
  markedReview: boolean;
  timeSpentSecs: number;
};

type PalStatus = "answered" | "answered_marked" | "marked" | "not_answered" | "not_visited";

const PAL_LABEL: Record<PalStatus, string> = {
  answered: "Answered",
  answered_marked: "Answered & marked for review",
  marked: "Marked for review",
  not_answered: "Not answered",
  not_visited: "Not visited",
};

const PAL_BG: Record<PalStatus, string> = {
  answered: "var(--pal-answered)",
  answered_marked: "var(--pal-marked)",
  marked: "var(--pal-marked)",
  not_answered: "var(--pal-notanswered)",
  not_visited: "transparent",
};

function PaletteButton({
  number,
  status,
  isCurrent,
  onClick,
}: {
  number: number;
  status: PalStatus;
  isCurrent: boolean;
  onClick: () => void;
}) {
  const visited = status !== "not_visited";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Go to question ${number}, ${PAL_LABEL[status].toLowerCase()}`}
      aria-current={isCurrent ? "true" : undefined}
      className={`relative h-9 rounded-md border text-xs ${
        visited ? "border-transparent text-white" : "border-[rgba(var(--ink-rgb),0.2)] text-[var(--ink-dim)]"
      } ${isCurrent ? "font-bold ring-2 ring-[var(--ink)] ring-offset-1" : ""}`}
      style={{ background: PAL_BG[status], fontFamily: "var(--mono)" }}
    >
      {number}
      {status === "answered_marked" && (
        <span className="absolute bottom-0.5 right-0.5 h-2 w-2 rounded-full border border-white bg-[var(--pal-answered)]" />
      )}
    </button>
  );
}

function PaletteLegend({ counts }: { counts: Record<PalStatus, number> }) {
  const order: PalStatus[] = ["answered", "not_answered", "marked", "answered_marked", "not_visited"];
  return (
    <ul className="space-y-1.5">
      {order.map((s) => (
        <li key={s} className="flex items-center gap-2 text-xs">
          <span
            className={`relative flex h-5 w-5 shrink-0 items-center justify-center rounded ${
              s === "not_visited" ? "border border-[rgba(var(--ink-rgb),0.2)]" : ""
            }`}
            style={{ background: PAL_BG[s] }}
            aria-hidden="true"
          />
          <span className="flex-1 leading-tight">{PAL_LABEL[s]}</span>
          <span className="font-semibold" style={{ fontFamily: "var(--mono)" }}>{counts[s]}</span>
        </li>
      ))}
    </ul>
  );
}

function MeAttemptView({
  attemptId,
  onExit,
  onSubmitted,
}: {
  attemptId: number;
  onExit: () => void;
  onSubmitted: (attemptId: number) => void;
}) {
  const queryClient = useQueryClient();
  const attempt = useQuery({
    queryKey: ["me-attempt", attemptId],
    queryFn: () => api.meGetAttempt({ attemptId }),
  });
  const data: MeAttemptData | undefined = attempt.data;

  const [local, setLocal] = useState<Record<number, LocalAnswer> | null>(null);
  const [index, setIndex] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [showPalette, setShowPalette] = useState(false);
  const [confirmingSubmit, setConfirmingSubmit] = useState(false);
  const [visited, setVisited] = useState<ReadonlySet<number>>(new Set());
  const qStartRef = useRef<number>(Date.now());
  const confirmRef = useRef<HTMLDivElement | null>(null);
  const currentQidRef = useRef<number | null>(null);
  const submittedRef = useRef(false);

  const save = useMutation({
    mutationFn: async (args: {
      questionId: number;
      selected: "A" | "B" | "C" | "D" | null;
      markedReview: boolean;
      timeSpentSecs: number;
    }) => await api.meSaveAnswer({ attemptId, ...args }),
  });
  const submit = useMutation({
    mutationFn: async (timeUsedSecs: number) => await api.meSubmitAttempt({ attemptId, timeUsedSecs }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["me-home"] });
      onSubmitted(attemptId);
    },
  });

  const answers: Record<number, LocalAnswer> | null =
    local ??
    (data
      ? Object.fromEntries(
          data.questions.map((q) => [
            q.questionId,
            { selected: q.selected, markedReview: q.markedReview, timeSpentSecs: q.timeSpentSecs },
          ]),
        )
      : null);

  // Countdown, initialised from the server's remaining time.
  useEffect(() => {
    if (data && secondsLeft == null) setSecondsLeft(data.secondsLeft);
  }, [data, secondsLeft]);
  useEffect(() => {
    if (secondsLeft == null || secondsLeft <= 0) return;
    const t = setInterval(() => setSecondsLeft((s) => (s == null ? s : Math.max(0, s - 1))), 1000);
    return () => clearInterval(t);
  }, [secondsLeft == null]);

  const questions = data?.questions ?? [];
  const current = questions[Math.min(index, Math.max(0, questions.length - 1))];

  useEffect(() => {
    if (current && currentQidRef.current !== current.questionId) {
      currentQidRef.current = current.questionId;
      qStartRef.current = Date.now();
      setVisited((prev) => (prev.has(current.questionId) ? prev : new Set(prev).add(current.questionId)));
    }
  }, [current]);

  function flushTime(state: Record<number, LocalAnswer>, qid: number): Record<number, LocalAnswer> {
    const elapsed = Math.floor((Date.now() - qStartRef.current) / 1000);
    const prev = state[qid];
    if (!prev || elapsed <= 0) return state;
    qStartRef.current = Date.now();
    return { ...state, [qid]: { ...prev, timeSpentSecs: prev.timeSpentSecs + elapsed } };
  }

  function persist(qid: number, a: LocalAnswer) {
    save.mutate({
      questionId: qid,
      selected: (a.selected as "A" | "B" | "C" | "D" | null) ?? null,
      markedReview: a.markedReview,
      timeSpentSecs: a.timeSpentSecs,
    });
  }

  function updateCurrent(patch: Partial<LocalAnswer>, flush: boolean) {
    if (!answers || !current) return;
    let next = { ...answers };
    if (flush) next = flushTime(next, current.questionId);
    const merged = { ...(next[current.questionId] as LocalAnswer), ...patch };
    next = { ...next, [current.questionId]: merged };
    setLocal(next);
    persist(current.questionId, merged);
  }

  function goTo(i: number) {
    if (!answers || !current) return;
    const next = flushTime({ ...answers }, current.questionId);
    setLocal(next);
    const cur = next[current.questionId];
    if (cur) persist(current.questionId, cur);
    setIndex(i);
    setShowPalette(false);
  }

  function markForReviewAndNext() {
    if (!answers || !current) return;
    let next = flushTime({ ...answers }, current.questionId);
    const merged = { ...(next[current.questionId] as LocalAnswer), markedReview: true };
    next = { ...next, [current.questionId]: merged };
    setLocal(next);
    persist(current.questionId, merged);
    if (index < questions.length - 1) setIndex(index + 1);
    setShowPalette(false);
  }

  async function drainSaves() {
    // Wait (max ~5s) for in-flight save calls so a fast Exit or Submit
    // never outruns the last response the user gave.
    for (let i = 0; i < 50 && queryClient.isMutating() > 0; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  async function handleExit() {
    if (answers && current) {
      const flushed = flushTime({ ...answers }, current.questionId);
      const cur2 = flushed[current.questionId];
      if (cur2) persist(current.questionId, cur2);
    }
    await drainSaves();
    onExit();
  }

  async function doSubmit() {
    if (!data || submittedRef.current) return;
    submittedRef.current = true;
    let timeUsed = data.durationSecs - (secondsLeft ?? 0);
    if (answers && current) {
      const flushed = flushTime({ ...answers }, current.questionId);
      const cur = flushed[current.questionId];
      if (cur) persist(current.questionId, cur);
      timeUsed = Math.min(data.durationSecs, Math.max(0, timeUsed));
    }
    await drainSaves();
    submit.mutate(timeUsed);
  }

  useEffect(() => {
    if (confirmingSubmit) {
      confirmRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [confirmingSubmit]);

  // Auto-submit when the clock runs out.
  useEffect(() => {
    if (secondsLeft === 0 && data && !submittedRef.current) void doSubmit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secondsLeft, data]);

  if (attempt.isPending || !data || !answers || !current) {
    return (
      <div className="empty" style={{ marginTop: "16vh" }}>
        <b>{attempt.error ? "This attempt is no longer active." : "Loading attempt…"}</b>
        {attempt.error && (
          <>
            <br />
            {String(attempt.error)}
            <div style={{ marginTop: 14 }}>
              <button type="button" className="btn primary" onClick={onExit}>
                Back to tests
              </button>
            </div>
          </>
        )}
      </div>
    );
  }

  const cur = answers[current.questionId] as LocalAnswer;

  function statusOf(qid: number): PalStatus {
    const a = answers?.[qid];
    if (a?.selected && a?.markedReview) return "answered_marked";
    if (a?.selected) return "answered";
    if (a?.markedReview) return "marked";
    if (visited.has(qid) || qid === current?.questionId) return "not_answered";
    return "not_visited";
  }

  const counts: Record<PalStatus, number> = {
    answered: 0,
    answered_marked: 0,
    marked: 0,
    not_answered: 0,
    not_visited: 0,
  };
  for (const q of questions) counts[statusOf(q.questionId)]++;
  const answeredCount = counts.answered + counts.answered_marked;
  const markedCount = counts.marked + counts.answered_marked;
  const lowTime = secondsLeft != null && secondsLeft <= 300;
  const isLast = index >= questions.length - 1;

  const paletteGrid = (colsClass: string) => (
    <div className={`grid ${colsClass} gap-1.5`}>
      {questions.map((q, i) => (
        <PaletteButton
          key={q.questionId}
          number={q.number}
          status={statusOf(q.questionId)}
          isCurrent={i === index}
          onClick={() => goTo(i)}
        />
      ))}
    </div>
  );

  return (
    <div className="pt-4">
      {/* Attempt header — deck bento card, timer pill turns peach when low */}
      <header className={`${CARD} sticky top-2 z-20 px-4 py-3`}>
        <div className="flex items-center gap-3">
          <button type="button" onClick={handleExit} aria-label="Exit attempt (progress is saved)" className={BTN_GHOST}>
            ← Exit
          </button>
          <p className="min-w-0 flex-1 truncate text-sm font-semibold sm:text-base">
            {data.testTitle.split(":")[0]}
            <span className="ml-2 hidden font-normal text-[var(--ink-dim)] sm:inline">
              {modeLabel(data.mode)} re-attempt
            </span>
          </p>
          <div
            className={`shrink-0 rounded-xl px-3 py-1 text-right ${lowTime ? "bg-[var(--peachbg)]" : "bg-[var(--lavsoft)]"}`}
          >
            <span
              className="block text-[9px] font-semibold uppercase text-[var(--ink-dim)]"
              style={{ letterSpacing: "0.14em" }}
            >
              Time Left
            </span>
            <span className="block text-lg font-bold leading-tight" style={{ fontFamily: "var(--mono)" }} aria-label="Time remaining">
              {fmtClock(secondsLeft ?? 0)}
            </span>
          </div>
        </div>
        <div className="mt-2 flex items-center gap-3">
          <p className="flex-1 text-[11px] text-[var(--ink-dim)]" style={{ fontFamily: "var(--mono)" }}>
            {answeredCount}/{questions.length} answered
            {markedCount > 0 && ` · ${markedCount} marked`}
          </p>
          <button
            type="button"
            onClick={() => setShowPalette((v) => !v)}
            aria-expanded={showPalette}
            className="rounded-full border-[1.5px] border-[rgba(var(--ink-rgb),0.25)] px-2.5 py-1 text-xs font-semibold lg:hidden"
          >
            Question Palette
          </button>
        </div>
        <div
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--trackbg)]"
          role="progressbar"
          aria-valuenow={answeredCount}
          aria-valuemax={questions.length}
          aria-label="Questions answered"
        >
          <div className="h-full bg-[var(--greendeep)]" style={{ width: `${questions.length ? (answeredCount / questions.length) * 100 : 0}%` }} />
        </div>
        {showPalette && (
          <div className="mt-3 border-t border-[rgba(var(--ink-rgb),0.12)] pt-3 lg:hidden">
            <div className="mb-3 max-w-xs">
              <PaletteLegend counts={counts} />
            </div>
            <div className="max-h-56 overflow-y-auto">{paletteGrid("grid-cols-8 sm:grid-cols-10")}</div>
          </div>
        )}
      </header>

      <div className="flex items-stretch gap-4">
        {/* Question pane */}
        <section className={`${CARD} mt-4 min-w-0 flex-1 p-5`} aria-label={`Question ${current.number}`}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b-[1.5px] border-[rgba(var(--ink-rgb),0.13)] pb-2">
            <p className="text-base font-bold sm:text-lg">Question No. {current.number}</p>
            <p className="text-[11px] text-[var(--ink-dim)] sm:text-xs" style={{ fontFamily: "var(--mono)" }}>
              Marks: <span className="font-bold text-[var(--greendeep)]">+2</span> · Negative:{" "}
              <span className="font-bold text-[var(--bad)]">−0.66</span>
              {" · "}
              {index + 1} of {questions.length}
            </p>
          </div>

          <p className="mt-3 whitespace-pre-wrap text-base leading-relaxed">{current.questionText}</p>

          <div className="mt-5 space-y-2" role="radiogroup" aria-label="Options">
            {Object.entries(current.options).map(([letter, text]) => {
              const selected = cur.selected === letter;
              return (
                <button
                  key={letter}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => updateCurrent({ selected: selected ? null : letter }, false)}
                  className={`flex w-full items-start gap-3 rounded-xl border-[1.5px] px-3.5 py-3 text-left text-base ${
                    selected
                      ? "border-[var(--lavdeep)] bg-[var(--lavsoft)] font-medium"
                      : "border-[rgba(var(--ink-rgb),0.16)] bg-[var(--softbg)]"
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-sm ${
                      selected ? "bg-[var(--ink)] text-[var(--onink)]" : "border border-[var(--ink-dim)] text-[var(--ink-dim)]"
                    }`}
                    style={{ fontFamily: "var(--mono)" }}
                  >
                    {letter}
                  </span>
                  <span className="whitespace-pre-wrap leading-relaxed">{text}</span>
                </button>
              );
            })}
          </div>

          {cur.markedReview && (
            <p className="mt-3 flex items-center gap-2 text-sm" style={{ color: "var(--lavdeep)" }}>
              <span className="font-semibold">Marked for review</span>
              <button type="button" onClick={() => updateCurrent({ markedReview: false }, false)} className="underline underline-offset-2">
                Unmark
              </button>
            </p>
          )}

          {/* Action bar */}
          <div className="sticky bottom-0 mt-6 flex flex-wrap items-center gap-2 border-t border-[rgba(var(--ink-rgb),0.12)] bg-[var(--card)] py-3">
            <button
              type="button"
              onClick={() => updateCurrent({ selected: null }, false)}
              disabled={cur.selected == null}
              className={BTN_GHOST}
            >
              Clear Response
            </button>
            <button
              type="button"
              onClick={markForReviewAndNext}
              className="rounded-full bg-[var(--cta)] px-4 py-2 text-sm font-semibold text-[var(--ontint)]"
            >
              Mark for Review &amp; Next
            </button>
            <span className="flex-1" />
            <button type="button" onClick={() => goTo(Math.max(0, index - 1))} disabled={index === 0} className={BTN_GHOST}>
              ← Previous
            </button>
            <button
              type="button"
              onClick={() => goTo(index + 1)}
              disabled={isLast}
              className="rounded-full bg-[var(--greendeep)] px-4 py-2 text-sm font-bold text-[var(--ongreen)] disabled:opacity-40"
            >
              Save &amp; Next →
            </button>
            <button type="button" onClick={() => setConfirmingSubmit(true)} className={BTN_PRIMARY}>
              Submit Test
            </button>
          </div>

          {confirmingSubmit && (
            <div ref={confirmRef} className="mt-4 rounded-2xl border-[1.5px] border-[var(--ink)] bg-[var(--softbg)] p-4" role="alertdialog" aria-label="Confirm submission">
              <p className="text-sm font-bold">Submit this test?</p>
              <p className="mt-1 text-sm text-[var(--ink-dim)]" style={{ fontFamily: "var(--mono)" }}>
                {answeredCount} answered · {questions.length - answeredCount} not answered · {markedCount} marked for review
              </p>
              <div className="mt-3 flex gap-2">
                <button type="button" disabled={submit.isPending} onClick={doSubmit} className={`${BTN_PRIMARY} flex-1`}>
                  {submit.isPending ? "Scoring…" : "Submit and see results"}
                </button>
                <button type="button" onClick={() => setConfirmingSubmit(false)} className={BTN_GHOST}>
                  Keep going
                </button>
              </div>
              {submit.error && <p className="mt-2 text-sm text-[var(--bad)]">{String(submit.error)}</p>}
            </div>
          )}
        </section>

        {/* Palette sidebar (desktop) */}
        <aside className={`${CARD} sticky top-24 mt-4 hidden w-[290px] shrink-0 self-start lg:block`} aria-label="Question palette">
          <div className="border-b border-[rgba(var(--ink-rgb),0.1)] px-4 py-3">
            <p
              className="text-[0.68rem] font-bold uppercase text-[var(--ink-dim)]"
              style={{ fontFamily: "var(--mono)", letterSpacing: "0.14em" }}
            >
              Answer Status
            </p>
            <div className="mt-2">
              <PaletteLegend counts={counts} />
            </div>
          </div>
          <div className="max-h-[46vh] overflow-y-auto px-4 py-3">
            <p
              className="text-[0.68rem] font-bold uppercase text-[var(--ink-dim)]"
              style={{ fontFamily: "var(--mono)", letterSpacing: "0.14em" }}
            >
              Question Palette
            </p>
            <div className="mt-2">{paletteGrid("grid-cols-5")}</div>
          </div>
          <div className="border-t border-[rgba(var(--ink-rgb),0.1)] px-4 py-3">
            <button type="button" onClick={() => setConfirmingSubmit(true)} className={`${BTN_PRIMARY} w-full`}>
              Submit Test
            </button>
            <p className="mt-2 text-center text-[11px] text-[var(--ink-dim)]" style={{ fontFamily: "var(--mono)" }}>
              {answeredCount} of {questions.length} answered
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Results / review — question, your pick, original pick, correct answer.
// No solutions: the integrated copy carries questions and answers only.
// ---------------------------------------------------------------------------

/** Fixed = originally wrong/skipped, now right. Still wrong = originally
 *  wrong, still not right. Regressed = originally right, now wrong. */
function fixBadge(item: MeResultItem): { label: string; cls: string } | null {
  if (item.origStatus === "Correct") {
    return item.outcome === "incorrect" || item.outcome === "skipped"
      ? { label: "Regressed — you had this right originally", cls: "bg-[var(--peachbg)] text-[var(--bad)]" }
      : null;
  }
  if (item.outcome === "correct")
    return { label: "Fixed ✓ — wrong originally, right now", cls: "bg-[var(--sagebg)] text-[var(--greendeep)]" };
  return { label: "Still wrong — needs work", cls: "bg-[var(--peachbg)] text-[var(--bad)]" };
}

function MeResultsView({
  attemptId,
  initialOpenId,
  onBack,
  onAnalytics,
}: {
  attemptId: number;
  initialOpenId: number | null;
  onBack: () => void;
  onAnalytics: (attemptId: number) => void;
}) {
  const results = useQuery({
    queryKey: ["me-results", attemptId],
    queryFn: () => api.meGetResults({ attemptId }),
  });
  const [filter, setFilter] = useState<string>("all");
  const [openId, setOpenId] = useState<number | null>(initialOpenId);
  const data = results.data;

  if (results.isPending || !data) {
    return (
      <div className="empty" style={{ marginTop: 22 }}>
        <b>{results.error ? `Could not load results: ${String(results.error)}` : "Scoring…"}</b>
      </div>
    );
  }

  const a = data.attempt;
  const fixedCount = data.items.filter((i) => fixBadge(i)?.label.startsWith("Fixed")).length;
  const stillCount = data.items.filter((i) => fixBadge(i)?.label.startsWith("Still")).length;
  const filters: { key: string; label: string; match: (i: MeResultItem) => boolean }[] = [
    { key: "all", label: `All (${data.items.length})`, match: () => true },
    {
      key: "correct",
      label: `Correct (${data.items.filter((i) => i.outcome === "correct").length})`,
      match: (i) => i.outcome === "correct",
    },
    {
      key: "incorrect",
      label: `Wrong (${data.items.filter((i) => i.outcome === "incorrect").length})`,
      match: (i) => i.outcome === "incorrect",
    },
    {
      key: "skipped",
      label: `Skipped (${data.items.filter((i) => i.outcome === "skipped").length})`,
      match: (i) => i.outcome === "skipped",
    },
    {
      key: "fixed",
      label: `Fixed (${fixedCount})`,
      match: (i) => fixBadge(i)?.label.startsWith("Fixed") ?? false,
    },
    {
      key: "still",
      label: `Still wrong (${stillCount})`,
      match: (i) => fixBadge(i)?.label.startsWith("Still") ?? false,
    },
  ];
  const active = filters.find((f) => f.key === filter) ?? filters[0];
  const visible = data.items.filter(active?.match ?? (() => true));

  return (
    <div className="pt-5">
      <section className="rounded-[22px] bg-[var(--herograd)] p-5 shadow-[var(--cardshadow)] sm:p-6" aria-label="Test result">
        <div
          className="text-[0.66rem] font-semibold uppercase text-[var(--ink-dim)]"
          style={{ fontFamily: "var(--mono)", letterSpacing: "0.18em" }}
        >
          Test Result · Made Easy re-attempt
        </div>
        <h3 className="mt-1 text-xl font-semibold leading-snug sm:text-2xl">{a.testTitle.split(":")[0]}</h3>
        <p className="mt-1 text-sm text-[var(--ink-dim)]">
          {modeLabel(a.mode)} re-attempt · {fmtDate(a.startedAt)}
          {a.timeUsedSecs != null && ` · finished in ${fmtClock(a.timeUsedSecs)}`}
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <p className="text-base" style={{ fontFamily: "var(--mono)" }}>
            <span className="text-[var(--greendeep)]">{a.correctCount} correct</span>
            {" · "}
            <span className="text-[var(--bad)]">{a.incorrectCount} wrong</span>
            {" · "}
            <span>{a.skippedCount} skipped</span>
            {fixedCount > 0 && (
              <>
                {" · "}
                <span className="text-[var(--greendeep)]">{fixedCount} fixed</span>
              </>
            )}
            {stillCount > 0 && (
              <>
                {" · "}
                <span className="text-[var(--bad)]">{stillCount} still wrong</span>
              </>
            )}
          </p>
          <span className="flex-1" />
          <button type="button" onClick={() => onAnalytics(attemptId)} className={BTN_PRIMARY}>
            View Analytics
          </button>
          <button type="button" onClick={onBack} className={BTN_GHOST}>
            All tests
          </button>
        </div>
      </section>

      <div className="mt-5 flex flex-wrap gap-1.5" role="group" aria-label="Filter questions">
        {filters.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            aria-pressed={filter === f.key}
            className={`rounded-full border-[1.5px] px-3 py-1.5 text-sm ${
              filter === f.key
                ? "border-[var(--ink)] bg-[var(--ink)] font-semibold text-[var(--onink)]"
                : "border-[rgba(var(--ink-rgb),0.2)] bg-[var(--card)]"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <ul className="mt-4 space-y-3">
        {visible.map((item) => {
          const open = openId === item.questionId;
          const badge = fixBadge(item);
          return (
            <li key={item.questionId} className={CARD}>
              <button
                type="button"
                onClick={() => setOpenId(open ? null : item.questionId)}
                aria-expanded={open}
                className="flex w-full flex-wrap items-center gap-2 px-4 py-3 text-left"
              >
                <span className="text-sm font-semibold" style={{ fontFamily: "var(--mono)" }}>
                  Q{item.number}
                </span>
                <span
                  className={`text-sm ${
                    item.outcome === "correct"
                      ? "text-[var(--greendeep)]"
                      : item.outcome === "incorrect"
                        ? "text-[var(--bad)]"
                        : "text-[var(--ink-dim)]"
                  }`}
                  style={{ fontFamily: "var(--mono)" }}
                >
                  {item.outcome === "correct" ? "✓ Correct" : item.outcome === "incorrect" ? "✗ Wrong" : "– Skipped"}
                </span>
                {badge && (
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}>
                    {badge.label.split(" — ")[0]}
                  </span>
                )}
                <span className="ml-auto shrink-0 text-[var(--ink-dim)]">{open ? "▾" : "▸"}</span>
              </button>
              {open && <MeResultDetail item={item} />}
            </li>
          );
        })}
      </ul>
      {visible.length === 0 && (
        <p className="py-8 text-center text-sm text-[var(--ink-dim)]">No questions in this group.</p>
      )}
    </div>
  );
}

function MeResultDetail({ item }: { item: MeResultItem }) {
  const badge = fixBadge(item);
  return (
    <div className="border-t border-[rgba(var(--ink-rgb),0.1)] px-4 py-4">
      <p className="whitespace-pre-wrap text-base leading-relaxed">{item.questionText}</p>
      <ul className="mt-4 space-y-1.5">
        {Object.entries(item.options).map(([letter, text]) => {
          const isCorrect = letter === item.correctAnswer;
          const isMine = letter === item.selected;
          const isOrig = letter === item.origMarked;
          return (
            <li
              key={letter}
              className={`flex items-start gap-2.5 rounded-xl border-[1.5px] px-3 py-2 text-sm ${
                isCorrect
                  ? "border-[var(--greendeep)] bg-[var(--sagebg)]"
                  : isMine
                    ? "border-[var(--bad)] bg-[var(--peachbg)]"
                    : "border-[rgba(var(--ink-rgb),0.14)]"
              }`}
            >
              <span className="mt-0.5 font-semibold" style={{ fontFamily: "var(--mono)" }}>{letter}</span>
              <span className="flex-1 whitespace-pre-wrap leading-relaxed">{text}</span>
              <span className="shrink-0 text-right text-[11px] leading-tight" style={{ fontFamily: "var(--mono)" }}>
                {isCorrect && <span className="block text-[var(--greendeep)]">correct answer</span>}
                {isMine && <span className="block text-[var(--bad)]">your answer</span>}
                {isOrig && <span className="block text-[var(--ink-dim)]">original pick</span>}
              </span>
            </li>
          );
        })}
      </ul>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
        <span className="rounded-full bg-[var(--softbg)] px-3 py-1.5">
          Originally:{" "}
          <b>{item.origMarked ? `option ${item.origMarked}` : "not attempted"}</b> ({item.origStatus.toLowerCase()})
        </span>
        <span className="rounded-full bg-[var(--softbg)] px-3 py-1.5">
          This attempt: <b>{item.selected ? `option ${item.selected}` : "skipped"}</b>
        </span>
        <span className="rounded-full bg-[var(--softbg)] px-3 py-1.5">
          Correct: <b>option {item.correctAnswer}</b>
        </span>
        {badge && <span className={`rounded-full px-3 py-1.5 font-semibold ${badge.cls}`}>{badge.label}</span>}
      </div>

      {item.timeSpentSecs > 0 && (
        <p className="mt-3 text-xs text-[var(--ink-dim)]" style={{ fontFamily: "var(--mono)" }}>
          Time on this question: {fmtClock(item.timeSpentSecs)}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Analytics — outcome split, accuracy, time usage, time-per-question
// distribution, question grid into the review, slowest questions, and
// this test's re-attempt history. Computed from the re-attempt itself.
// ---------------------------------------------------------------------------

const OUTCOME_COLOR: Record<MeAnalyticsItem["outcome"], string> = {
  correct: "var(--pal-answered)",
  incorrect: "var(--pal-notanswered)",
  skipped: "var(--pal-skipped)",
};

function OutcomeDonut({ correct, incorrect, skipped }: { correct: number; incorrect: number; skipped: number }) {
  const total = Math.max(1, correct + incorrect + skipped);
  const r = 52;
  const c = 2 * Math.PI * r;
  const parts: { value: number; color: string; label: string }[] = [
    { value: correct, color: OUTCOME_COLOR.correct, label: "Correct" },
    { value: incorrect, color: OUTCOME_COLOR.incorrect, label: "Wrong" },
    { value: skipped, color: OUTCOME_COLOR.skipped, label: "Skipped" },
  ];
  let acc = 0;
  return (
    <div className="flex items-center gap-5">
      <svg
        width="132"
        height="132"
        viewBox="0 0 132 132"
        role="img"
        aria-label={`Correct ${correct}, wrong ${incorrect}, skipped ${skipped}`}
        className="shrink-0"
      >
        <circle cx="66" cy="66" r={r} fill="none" style={{ stroke: "var(--trackbg)" }} strokeWidth="16" />
        {parts.map((p) => {
          const frac = p.value / total;
          const dash = frac * c;
          const offset = -acc * c;
          acc += frac;
          if (p.value === 0) return null;
          return (
            <circle
              key={p.label}
              cx="66"
              cy="66"
              r={r}
              fill="none"
              style={{ stroke: p.color }}
              strokeWidth="16"
              strokeDasharray={`${Math.max(0, dash - 2)} ${c - dash + 2}`}
              strokeDashoffset={offset}
              transform="rotate(-90 66 66)"
            />
          );
        })}
        <text x="66" y="62" textAnchor="middle" style={{ fill: "var(--ink)", fontSize: 20, fontWeight: 800 }}>
          {correct + incorrect + skipped}
        </text>
        <text x="66" y="80" textAnchor="middle" style={{ fill: "var(--ink-dim)", fontSize: 10, fontWeight: 600 }}>
          QUESTIONS
        </text>
      </svg>
      <ul className="space-y-2 text-sm">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-2">
            <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: p.color }} aria-hidden="true" />
            <span className="w-16">{p.label}</span>
            <span className="font-semibold" style={{ fontFamily: "var(--mono)" }}>{p.value}</span>
            <span className="text-xs text-[var(--ink-dim)]" style={{ fontFamily: "var(--mono)" }}>
              {Math.round((p.value / total) * 100)}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const TIME_BUCKETS: { label: string; max: number }[] = [
  { label: "Under 30s", max: 30 },
  { label: "30s – 1 min", max: 60 },
  { label: "1 – 2 min", max: 120 },
  { label: "2 – 3 min", max: 180 },
  { label: "Over 3 min", max: Number.POSITIVE_INFINITY },
];

function MeAnalyticsView({
  attemptId,
  onBack,
  onOpenAttempt,
  onReview,
}: {
  attemptId: number;
  onBack: () => void;
  onOpenAttempt: (attemptId: number) => void;
  onReview: (attemptId: number, questionId: number) => void;
}) {
  const analytics = useQuery({
    queryKey: ["me-analytics", attemptId],
    queryFn: () => api.meGetAnalytics({ attemptId }),
  });
  const data = analytics.data;

  if (analytics.isPending || !data) {
    return (
      <div className="empty" style={{ marginTop: 22 }}>
        <b>{analytics.error ? `Could not load analytics: ${String(analytics.error)}` : "Loading analytics…"}</b>
      </div>
    );
  }

  const a = data.attempt;
  const correct = a.correctCount ?? 0;
  const incorrect = a.incorrectCount ?? 0;
  const skipped = a.skippedCount ?? 0;
  const attempted = correct + incorrect;
  // Net accuracy under the test's own +2 / −0.66 marking — it can
  // go below 0% when wrong answers outweigh right ones.
  const accuracy = netAccuracyValue(correct, attempted) ?? 0;
  const timeUsed = a.timeUsedSecs ?? data.items.reduce((n, i) => n + i.timeSpentSecs, 0);
  const timePct = data.durationSecs > 0 ? Math.min(100, Math.round((timeUsed / data.durationSecs) * 100)) : 0;
  const avgPerQ = a.questionCount > 0 ? timeUsed / a.questionCount : 0;
  const pacePerQ = a.questionCount > 0 ? data.durationSecs / a.questionCount : 0;

  const buckets = TIME_BUCKETS.map((b, idx) => {
    const lo = idx === 0 ? -1 : (TIME_BUCKETS[idx - 1]?.max ?? 0);
    const inBucket = data.items.filter((i) => i.timeSpentSecs > lo && i.timeSpentSecs <= b.max);
    return {
      label: b.label,
      total: inBucket.length,
      correct: inBucket.filter((i) => i.outcome === "correct").length,
      incorrect: inBucket.filter((i) => i.outcome === "incorrect").length,
      skipped: inBucket.filter((i) => i.outcome === "skipped").length,
    };
  });
  const maxBucket = Math.max(1, ...buckets.map((b) => b.total));

  const slowest = [...data.items]
    .filter((i) => i.timeSpentSecs > 0)
    .sort((x, y) => y.timeSpentSecs - x.timeSpentSecs)
    .slice(0, 5);

  const statCards: { label: string; value: string; sub: string }[] = [
    { label: "Net accuracy", value: `${accuracy.toFixed(1)}%`, sub: `${correct} of ${attempted} attempted correct · +2 / −0.66 marking` },
    { label: "Attempted", value: `${attempted} / ${a.questionCount}`, sub: `${skipped} skipped` },
    { label: "Time used", value: fmtClock(timeUsed), sub: `of ${fmtClock(data.durationSecs)} allotted · ${timePct}%` },
    { label: "Avg per question", value: fmtClock(Math.round(avgPerQ)), sub: `portal pace ${fmtClock(Math.round(pacePerQ))} per question` },
  ];

  return (
    <div className="pt-5">
      <section className="rounded-[22px] bg-[var(--herograd)] p-5 shadow-[var(--cardshadow)] sm:p-6" aria-label="Test analytics">
        <div
          className="text-[0.66rem] font-semibold uppercase text-[var(--ink-dim)]"
          style={{ fontFamily: "var(--mono)", letterSpacing: "0.18em" }}
        >
          Test Analytics · Made Easy re-attempt
        </div>
        <h3 className="mt-1 text-xl font-semibold leading-snug sm:text-2xl">{a.testTitle.split(":")[0]}</h3>
        <p className="mt-1 text-sm text-[var(--ink-dim)]">
          {modeLabel(a.mode)} re-attempt · {fmtDate(a.startedAt)}
          {a.timeUsedSecs != null && ` · finished in ${fmtClock(a.timeUsedSecs)}`}
        </p>
        <div className="mt-4">
          <button type="button" onClick={onBack} className={BTN_GHOST}>
            ← All tests
          </button>
        </div>
      </section>

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {statCards.map((s) => (
          <div key={s.label} className={`${CARD} p-4`}>
            <p
              className="text-[11px] font-bold uppercase text-[var(--ink-dim)]"
              style={{ fontFamily: "var(--mono)", letterSpacing: "0.12em" }}
            >
              {s.label}
            </p>
            <p className="mt-1 text-2xl font-extrabold">{s.value}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--ink-dim)]">{s.sub}</p>
          </div>
        ))}
      </div>

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-2">
        <section className={`${CARD} p-5`} aria-label="Performance summary">
          <h3 className="text-base font-semibold">Performance summary</h3>
          <div className="mt-3">
            <OutcomeDonut correct={correct} incorrect={incorrect} skipped={skipped} />
          </div>
          <div className="mt-4 border-t border-[rgba(var(--ink-rgb),0.1)] pt-3">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--ink-dim)]">
              <span>Time used</span>
              <span style={{ fontFamily: "var(--mono)" }}>
                {fmtClock(timeUsed)} / {fmtClock(data.durationSecs)}
              </span>
            </div>
            <div
              className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-[var(--trackbg)]"
              role="progressbar"
              aria-valuenow={timePct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Share of allotted time used"
            >
              <div className="h-full bg-[var(--greendeep)]" style={{ width: `${timePct}%` }} />
            </div>
          </div>
        </section>

        <section className={`${CARD} p-5`} aria-label="Time spent per question">
          <h3 className="text-base font-semibold">Time spent per question</h3>
          <div className="mt-3 space-y-3">
            {buckets.map((b) => (
              <div key={b.label}>
                <div className="flex items-baseline justify-between text-xs">
                  <span className="font-medium">{b.label}</span>
                  <span className="text-[var(--ink-dim)]" style={{ fontFamily: "var(--mono)" }}>
                    {b.total} questions
                  </span>
                </div>
                <div
                  className="mt-1 flex h-4 overflow-hidden rounded bg-[var(--trackbg)]"
                  role="img"
                  aria-label={`${b.label}: ${b.correct} correct, ${b.incorrect} wrong, ${b.skipped} skipped`}
                >
                  {(
                    [
                      ["correct", b.correct],
                      ["incorrect", b.incorrect],
                      ["skipped", b.skipped],
                    ] as const
                  ).map(([outcome, n]) =>
                    n > 0 ? (
                      <div key={outcome} className="h-full" style={{ width: `${(n / maxBucket) * 100}%`, background: OUTCOME_COLOR[outcome] }} />
                    ) : null,
                  )}
                </div>
              </div>
            ))}
            <p className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-[11px] text-[var(--ink-dim)]">
              {(["correct", "incorrect", "skipped"] as const).map((o) => (
                <span key={o} className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ background: OUTCOME_COLOR[o] }} aria-hidden="true" />
                  {o === "correct" ? "Correct" : o === "incorrect" ? "Wrong" : "Skipped"}
                </span>
              ))}
            </p>
          </div>
        </section>
      </div>

      <section className={`${CARD} mt-5 p-5`} aria-label="Question-wise analysis">
        <h3 className="text-base font-semibold">Question-wise analysis</h3>
        <p className="mt-1 text-xs text-[var(--ink-dim)]">Tap a question to open it in the review.</p>
        <div className="mt-3 grid grid-cols-8 gap-1.5 sm:grid-cols-10 md:grid-cols-[repeat(auto-fill,minmax(2.25rem,1fr))]">
          {data.items.map((item) => (
            <button
              key={item.questionId}
              type="button"
              onClick={() => onReview(attemptId, item.questionId)}
              aria-label={`Question ${item.number}, ${item.outcome}, ${fmtClock(item.timeSpentSecs)} spent — open in review`}
              className="flex h-9 items-center justify-center rounded-md text-xs font-semibold text-white"
              style={{ background: OUTCOME_COLOR[item.outcome], fontFamily: "var(--mono)" }}
            >
              {item.number}
            </button>
          ))}
        </div>
        {slowest.length > 0 && (
          <div className="mt-5 border-t border-[rgba(var(--ink-rgb),0.1)] pt-4">
            <p
              className="text-[11px] font-bold uppercase text-[var(--ink-dim)]"
              style={{ fontFamily: "var(--mono)", letterSpacing: "0.12em" }}
            >
              Most time spent
            </p>
            <ul className="mt-2 divide-y divide-[rgba(var(--ink-rgb),0.08)]">
              {slowest.map((item) => (
                <li key={item.questionId}>
                  <button type="button" onClick={() => onReview(attemptId, item.questionId)} className="flex w-full items-center gap-3 py-2 text-left text-sm">
                    <span className="font-semibold" style={{ fontFamily: "var(--mono)" }}>
                      Q{item.number}
                    </span>
                    <span
                      className={
                        item.outcome === "correct"
                          ? "text-[var(--greendeep)]"
                          : item.outcome === "incorrect"
                            ? "text-[var(--bad)]"
                            : "text-[var(--ink-dim)]"
                      }
                    >
                      {item.outcome === "correct" ? "✓ Correct" : item.outcome === "incorrect" ? "✗ Wrong" : "– Skipped"}
                    </span>
                    <span className="ml-auto text-xs text-[var(--ink-dim)]" style={{ fontFamily: "var(--mono)" }}>
                      {fmtClock(item.timeSpentSecs)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {data.history.length > 1 && (
        <section className={`${CARD} mt-5 p-5`} aria-label="Your re-attempts of this test">
          <h3 className="text-base font-semibold">Your re-attempts of this test</h3>
          <ul className="mt-2 divide-y divide-[rgba(var(--ink-rgb),0.08)]">
            {data.history.map((h) => {
              const hAttempted = (h.correctCount ?? 0) + (h.incorrectCount ?? 0);
              const hAccuracy = (netAccuracyValue(h.correctCount ?? 0, hAttempted) ?? 0).toFixed(1);
              const isCurrent = h.id === attemptId;
              return (
                <li key={h.id} className={`flex flex-wrap items-center gap-3 py-3 ${isCurrent ? "rounded-xl bg-[var(--lavsoft)] px-3" : ""}`}>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">
                      {modeLabel(h.mode)}
                      {isCurrent && (
                        <span className="ml-2 rounded bg-[var(--ink)] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--onink)]">
                          This attempt
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--ink-dim)]">
                      {fmtDate(h.startedAt)} · {h.questionCount} questions · accuracy {hAccuracy}%
                    </p>
                  </div>
                  <p className="text-xs text-[var(--ink-dim)]" style={{ fontFamily: "var(--mono)" }}>
                    {h.correctCount}✓ {h.incorrectCount}✗ {h.skippedCount}–
                  </p>
                  {!isCurrent && (
                    <button type="button" onClick={() => onOpenAttempt(h.id)} className={BTN_GHOST}>
                      Analytics
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
