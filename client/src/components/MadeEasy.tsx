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
import { type ClassicSchemePref, type DesignPref } from "../lib/progress";
import { FluidColorToggle } from "./FluidColorToggle";
import { ClassicSchemeToggle } from "./ClassicSchemeToggle";
import { DashboardNav } from "./DashboardBar";

type MeHome = ApiResponse<typeof api, "meHome">;
type MeTest = MeHome["tests"][number];
type MeAttemptData = ApiResponse<typeof api, "meGetAttempt">;
type MeResults = ApiResponse<typeof api, "meGetResults">;
type MeResultItem = MeResults["items"][number];

type Mode = "full" | "wrong" | "wrong_skipped";
type MeView =
  | { name: "home" }
  | { name: "attempt"; attemptId: number }
  | { name: "results"; attemptId: number };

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
            />
          )}
          {view.name === "results" && (
            <MeResultsView
              attemptId={view.attemptId}
              initialOpenId={null}
              onBack={goHome}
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
}: {
  home: MeHome | undefined;
  loading: boolean;
  onStart: (attemptId: number) => void;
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
    // Wrong only / Wrong + skipped appear only after this visitor
    // has submitted an attempt for this test — their counts come
    // from that attempt, never from the original portal attempt.
    ...(test.hasSubmittedAttempt
      ? [
          { key: "wrong", label: "Wrong only" } as { key: Mode; label: string },
          { key: "wrong_skipped", label: "Wrong + skipped" } as { key: Mode; label: string },
        ]
      : []),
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
            <div className={`mt-2 grid gap-2 ${modes.length === 1 ? "grid-cols-1" : "grid-cols-3"}`} role="radiogroup" aria-label={`Re-attempt set for ${test.title}`}>
              {modes.map((m) => {
                const count = modeCount(test, m.key);
                // A re-attempt set with no questions in it (you got
                // them all right last time) stays visible but disabled.
                const empty = m.key !== "full" && count === 0;
                return (
                <button
                  key={m.key}
                  type="button"
                  role="radio"
                  aria-checked={mode === m.key}
                  disabled={empty}
                  title={empty ? "Nothing here — you got them all right in your last attempt" : undefined}
                  onClick={() => setMode(m.key)}
                  className={`rounded-2xl border-[1.5px] px-2.5 py-2.5 text-left ${
                    empty
                      ? "cursor-not-allowed border-[rgba(var(--ink-rgb),0.18)] bg-[var(--card)] opacity-50"
                      : mode === m.key
                        ? "border-[var(--ink)] bg-[var(--lavsoft)]"
                        : "border-[rgba(var(--ink-rgb),0.18)] bg-[var(--card)]"
                  }`}
                >
                  <span className="block text-sm font-semibold leading-tight">{m.label}</span>
                  <span className="mt-1 block text-[11px] text-[var(--ink-dim)]" style={{ fontFamily: "var(--mono)" }}>
                    {count} Q · {modeDuration(test, m.key)} min
                  </span>
                </button>
                );
              })}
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
}: {
  attemptId: number;
  initialOpenId: number | null;
  onBack: () => void;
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
  const filters: { key: string; label: string; match: (i: MeResultItem) => boolean }[] = [
    { key: "all", label: "All", match: () => true },
    {
      key: "correct",
      label: "Correct",
      match: (i) => i.outcome === "correct",
    },
    {
      key: "incorrect",
      label: "Wrong",
      match: (i) => i.outcome === "incorrect",
    },
    {
      key: "skipped",
      label: "Skipped",
      match: (i) => i.outcome === "skipped",
    },
    {
      key: "fixed",
      label: "Fixed",
      match: (i) => fixBadge(i)?.label.startsWith("Fixed") ?? false,
    },
    {
      key: "still",
      label: "Still wrong",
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
