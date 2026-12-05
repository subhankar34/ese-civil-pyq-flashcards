// Cover page: light bento dashboard + exam planner. Every number here is
// computed from server-saved progress (props.prog) plus this visit's
// session marks — the same computations the previous build ran, now fed
// from the server instead of localStorage.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
ALL,
SUBJ_COLORS,
SUBJ_LIST,
SUBJ_TOTALS,
TOTAL_PYQ,
TOTAL_THEORY,
TOTAL_UNCOVERED,
fmtNum,
type Card,
} from "../lib/deck";
import { netAccuracy, netAccuracyOr0, NET_ACCURACY_FLOOR, type ClassicSchemePref, type DesignPref, type PalettePref, type ProgressApi, type SessionState, type ThemePref } from "../lib/progress";
import { cardPasses, computePlanModel, dayRoundLabel, daySubjectCountLabel, originalLayout, PLAN_ROUNDS, ROTATION } from "../lib/dayplan";
import { CountUp, REDUCED_MOTION } from "../lib/ui";
import { ThemeToggle } from "./ThemeToggle";
import { DesignToggle } from "./DesignToggle";
import { FluidColorToggle } from "./FluidColorToggle";
import { ClassicSchemeToggle } from "./ClassicSchemeToggle";
import { DashboardNav } from "./DashboardBar";
import { DashGrid } from "./DashGrid";
import { DaywisePlan } from "./DaywisePlan";
import { FocusGuard } from "./FocusGuard";

const EXAM_DATE = new Date(2027, 0, 31);
const PLAN_TARGET = 250;
/** Projected Paper-II score unlocks only after today's two
 *  per-kind minimums are both met — at least this many PYQ
 *  attempts AND at least this many Random Questions today (a 2:3
 *  split, the same proportion as the original 30 PYQ + 45 Random
 *  gate). Attempts of one kind do not make up a shortfall in the
 *  other. The projection itself still pools both kinds. */
const PROJ_PYQ_MIN = 50;
const PROJ_RAND_MIN = 75;
/** Even once the minimum is met, the day's score stays hidden
 *  until this local hour (10 PM) — the reveal is the day's payoff. */
const REVEAL_HOUR = 22;

function dayStart(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}
function dateFromStr(s: string): Date {
  const [y = 1970, m = 1, d = 1] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function dayStrOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

interface CoverProps {
  api: ProgressApi;
  themePref: ThemePref;
  designPref: DesignPref;
  palettePref: PalettePref;
  cschemePref: ClassicSchemePref;
  /** Fluid colour: the user's freely picked dashboard accent
   *  ("#RRGGBB", "" = none — the preset palette drives the look). */
  fluidAccent: string;
  fluidAccent2: string;
  fluidRecents: string[];
  session: SessionState;
  rqSess: { a: number; c: number };
  /** The core deck with the user's own subject tags applied — every
   *  per-subject figure and the planner read subjects from here, so a
   *  question re-tagged in the Questions tab counts under its
   *  corrected subject on the cover too. */
  cards: Card[];
  uploadedCards: Card[];
  onTheory: () => void;
  onQuestions: () => void;
  onRandom: () => void;
  /** Open the shaky review: today's shaky cards, re-tested. */
  onShaky: () => void;
  onBrowse: () => void;
  /** Open Browse filtered to one category (theory / pyq / uncovered /
   *  uploaded) — the "Where your cards sit" rows in the dashboard grid. */
  onBrowseCategory: (preset: string) => void;
  /** Open one subject's block in Study (the Today card's current subject). */
  onSubjectBlock: (subjKey: string) => void;
  onAsk: () => void;
  onUpload: () => void;
  onUploaded: () => void;
  /** Open one daywise-planner day's set in Study (theory first). */
  onDaySet: (ids: number[], label: string) => void;
  /** Open the integrated Made Easy re-attempt section. */
  onMadeEasy: () => void;
  /** Open the Notes tab: the user's full subject PDFs. */
  onNotes: () => void;
  /** Notes PDFs stored for the Notes tab (16 once seeded). */
  notesCount: number;
  /** Total pages across the stored notes PDFs (458 once seeded). */
  notesPages: number;
  /** Submitted Made Easy re-attempts so far (0 until the first one). */
  meSubmitted: number;
  /** Whether a Made Easy re-attempt is currently in progress. */
  meInProgress: boolean;
  /** All Made Easy re-attempt summaries (passed for the cover; the
   *  Made Easy section itself reads its own home query). */
  meAttempts: {
    status: string;
    questionCount: number;
    correctCount: number | null;
    incorrectCount: number | null;
    skippedCount: number | null;
  }[];
}

export function Cover(props: CoverProps) {
  const session = props.session;
  const rqSess = props.rqSess;

  // Card lookup over the tag-corrected deck (props.cards), so the
  // per-subject counts below follow the user's own subject tags.
  const byId = useMemo(() => {
    const m: Record<number, Card> = {};
    for (const c of props.cards) m[c.id] = c;
    return m;
  }, [props.cards]);

  const data = useMemo(() => {
    const p = props.api.prog;
    let th = 0;
    let qGot = 0;
    let uGot = 0;
    let uncMarked = 0;
    let shaky = 0;
    let pyqAtt = 0;
    let pyqGot = 0;
    const touched: Record<number, boolean> = {};
    const perSubj: Record<string, number> = {};
    const perTh: Record<string, number> = {};
    const perQ: Record<string, number> = {};
    for (const k of SUBJ_LIST) {
      perSubj[k] = 0;
      perTh[k] = 0;
      perQ[k] = 0;
    }
    for (const idStr of Object.keys(p.marks)) {
      const id = Number(idStr);
      touched[id] = true;
      const c = byId[id];
      if (!c) continue;
      if (p.marks[idStr] === "shaky") shaky++;
      if (c.kind === "uncovered") uncMarked++;
      if (c.kind === "pyq") {
        pyqAtt++;
        if (p.marks[idStr] === "got") {
          pyqGot++;
          qGot++;
          const pq = perQ[c.subj];
          if (pq != null) perQ[c.subj] = pq + 1;
        }
      } else if (c.kind === "uncovered" && p.marks[idStr] === "got") {
        uGot++;
      }
      if (c.kind !== "theory" && p.marks[idStr] === "got") {
        const ps = perSubj[c.subj];
        if (ps != null) perSubj[c.subj] = ps + 1;
      }
    }
    for (const id of p.theoryRead) {
      touched[id] = true;
      const c = byId[id];
      if (c && c.kind === "theory") {
        th++;
        const pt2 = perTh[c.subj];
        if (pt2 != null) perTh[c.subj] = pt2 + 1;
        const ps2 = perSubj[c.subj];
        if (ps2 != null) perSubj[c.subj] = ps2 + 1;
      }
    }
    const done = th + qGot + uGot;
    return {
      th, qGot, uGot, shaky, pyqAtt, pyqGot, touched, perSubj, perTh, perQ, done,
      uncTouched: TOTAL_UNCOVERED - uncMarked,
    };
  }, [props.api.prog, byId]);

  const p = props.api.prog;

  // ---- current subject: the daywise plan's focus subject for today,
  // computed live from the plan start + saved progress (lib/dayplan) —
  // the same subject the planner card above names for today. It
  // advances day by day through the rotation; it is NOT pinned to CPM.
  const planModel = useMemo(() => computePlanModel(p, props.cards), [p, props.cards]);
  const focusKey =
    planModel.todayPlan?.subj ??
    ROTATION[planModel.todayIdx % Math.max(1, ROTATION.length)] ??
    "CPM";
  const focusPlan = planModel.todayPlan;
  const focusName = SUBJ_TOTALS[focusKey]?.name ?? focusKey;
  const focusTotal = props.cards.filter((c) => c.subj === focusKey).length;
  const focusSub =
    focusPlan && focusPlan.theory.length + focusPlan.questions.length > 0
      ? `Today's set in the daywise plan · ${focusPlan.theory.length} theory + ${focusPlan.questions.length} questions across ${daySubjectCountLabel(focusPlan)}${dayRoundLabel(focusPlan) ? ` · ${dayRoundLabel(focusPlan)}` : ""} — this block starts its biggest subject`
      : focusTotal
        ? `Quick-start block · ${focusTotal} cards, theory first`
        : "Quick-start block · theory first";

  // ---- uploaded section (counted separately; never in the core totals)
  const upTotal = props.uploadedCards.length;
  const upDone = props.uploadedCards.filter((c) =>
    c.uplKind === "theory"
      ? p.theoryRead.includes(c.id)
      : p.marks[String(c.id)] === "got",
  ).length;
  const upPct = upTotal ? Math.round((upDone / upTotal) * 100) : 0;
  const upFiles = [...new Set(props.uploadedCards.map((c) => c.sourceFile ?? ""))].filter(Boolean);

  // ---- shaky review: the cards marked shaky TODAY (todayMarks),
  // across the core deck and the uploaded cards. The shaky review
  // re-tests exactly this pile; the all-time shaky count stays in the
  // planner card below.
  const shakyToday = useMemo(() => {
    const tm = p.todayMarks;
    const list = [...props.cards, ...props.uploadedCards].filter(
      (c) => tm[String(c.id)] === "shaky",
    );
    return {
      n: list.length,
      q: list.filter((c) => c.kind === "pyq" || c.kind === "uncovered").length,
      th: list.filter((c) => c.kind === "theory").length,
      up: list.filter((c) => c.kind === "uploaded").length,
    };
  }, [p.todayMarks, props.cards, props.uploadedCards]);
  const shakyParts = [
    shakyToday.q ? `${shakyToday.q} question${shakyToday.q === 1 ? "" : "s"}` : "",
    shakyToday.th ? `${shakyToday.th} theory` : "",
    shakyToday.up ? `${shakyToday.up} uploaded` : "",
  ].filter(Boolean);

  // ---- shaky review, all-time pile: every card whose latest mark is
  // still shaky, whenever it was marked — the same cards the Daily
  // targets row counts as "Still-shaky cards to revise". The review's
  // All-time pile re-tests exactly these, so that count always has a
  // re-attempt path even on a day when nothing new landed shaky.
  const shakyAll = useMemo(
    () =>
      [...props.cards, ...props.uploadedCards].filter(
        (c) => p.marks[String(c.id)] === "shaky",
      ).length,
    [p.marks, props.cards, props.uploadedCards],
  );

  const overall = Math.round((data.done / ALL.length) * 100);
  const thPct = Math.round((data.th / TOTAL_THEORY) * 100);
  const qPct = Math.round((data.qGot / TOTAL_PYQ) * 100);
  const rPct = netAccuracyOr0(p.rand.c, p.rand.a);
  const bPct = Math.round((Object.keys(data.touched).length / ALL.length) * 100);

  // ---- session accuracy (this visit: flashcards + generated
  // questions) — NET accuracy under ESE marking (+2 / −0.66, see
  // lib/progress netAccuracy), so it can go below 0% when wrong
  // marks outweigh right ones.
  const sGot = session.seq.filter((m) => m === "got").length;
  const sTot = session.seq.length + rqSess.a;
  const sCor = sGot + rqSess.c;
  const accPct: number | null = netAccuracy(sCor, sTot);
  let accSub = sTot
    ? `${sCor} correct of ${sTot} marked this visit — flashcards and generated questions combined, net of −0.66 per wrong mark.`
    : "Mark cards or answer generated questions and your accuracy for this visit lands here.";
  if (sTot && !rqSess.a && session.seq.length >= 2) {
    const gg = session.seq.filter((m) => m === "got").length;
    const prevAcc =
      netAccuracy(gg - (session.seq[session.seq.length - 1] === "got" ? 1 : 0), session.seq.length - 1) ?? 0;
    const dPts = (accPct ?? 0) - prevAcc;
    if (dPts > 0) accSub += ` ↑ ${dPts} pts on the last card.`;
    else if (dPts < 0) accSub += ` ↓ ${-dPts} pts on the last card.`;
  }

  // ---- rotating metric card (session accuracy <-> deck completed)
  const [metricView, setMetricView] = useState(0);
  const [swapping, setSwapping] = useState(false);
  useEffect(() => {
    if (REDUCED_MOTION) return;
    const iv = setInterval(() => {
      if (document.hidden) return;
      setSwapping(true);
      setTimeout(() => {
        setMetricView((v) => (v === 0 ? 1 : 0));
        setSwapping(false);
      }, 190);
    }, 4200);
    return () => clearInterval(iv);
  }, []);

  // ---- cover line chart (Classic design's session card)
  const { chartPts, chartLab } = useMemo(() => {
    let series: number[];
    let lab: string;
    if (session.seq.length) {
      let cg = 0;
      series = session.seq.map((m, i) => {
        if (m === "got") cg++;
        return netAccuracyOr0(cg, i + 1);
      });
      lab = "Session net accuracy after each card marked this visit, in percent (ESE marking — can go below 0)";
    } else {
      series = SUBJ_LIST.map((k) => {
        const t = SUBJ_TOTALS[k];
        return t && t.total ? Math.round(((data.perSubj[k] ?? 0) / t.total) * 100) : 0;
      });
      lab = "Completion percent for each of the 16 subjects";
    }
    if (series.length === 1) series.push(series[0] ?? 0);
    const CW = 300, CH = 86, cpl = 4, cpr = 10, cpt = 10, cpb = 10;
    // Session series are net accuracy (floor −33%); the fallback
    // completion series stays on the plain 0–100 scale.
    const vMin = session.seq.length ? NET_ACCURACY_FLOOR : 0;
    const CX = (i: number) => cpl + (i * (CW - cpl - cpr)) / (series.length - 1);
    const CY = (v: number) => cpt + ((100 - v) / (100 - vMin)) * (CH - cpt - cpb);
    const pts = series.map((v, i) => `${CX(i).toFixed(1)},${CY(v).toFixed(1)}`).join(" ");
    return {
      chartLab: lab,
      chartPts: {
        pts,
        lastX: CX(series.length - 1).toFixed(1),
        lastY: CY(series[series.length - 1] ?? 0).toFixed(1),
      },
    };
  }, [session.seq, data.perSubj]);

  // ---- planner: the three-round plan (every planned card covered
  // PLAN_ROUNDS times before the exam — lib/dayplan). The daily
  // targets are the passes still left ÷ days left, so they run at
  // roughly three times the old single-round pace; the pace figures
  // below measure progress through all three rounds, while the
  // unique-coverage figures (covPct, Targets & progress) keep their
  // first-cover meaning.
  const now = new Date();
  const daysLeft = Math.max(0, Math.round((dayStart(EXAM_DATE).getTime() - dayStart(now).getTime()) / 86400000));
  const dl = Math.max(daysLeft, 1);
  const thLeft = planModel.work.thLeft;
  const qLeft = planModel.work.qLeft;
  const thTarget = Math.ceil(thLeft / dl);
  const qTarget = Math.ceil(qLeft / dl);
  const passPct = planModel.work.total
    ? Math.round((planModel.work.done / planModel.work.total) * 100)
    : 0;
  // Passes still to go per subject (for the Targets & progress rows:
  // a subject can be fully covered once and still owe passes).
  const subjPassLeft = useMemo(() => {
    const out: Record<string, number> = {};
    for (const c of props.cards) {
      if (c.kind !== "theory" && c.kind !== "pyq") continue;
      const passes = cardPasses(p, c.id, planModel.readSet, planModel.markedSet);
      const left = Math.max(0, PLAN_ROUNDS - Math.min(PLAN_ROUNDS, passes));
      if (left > 0) out[c.subj] = (out[c.subj] ?? 0) + left;
    }
    return out;
  }, [props.cards, p, planModel.readSet, planModel.markedSet]);
  const thToday = p.today.theoryIds.length;
  const qToday = p.today.questionIds.length;
  // ---- Today card analytics: today's assignment vs what is already
  // done today. The plan's today set is the still-to-do remainder —
  // a card worked today is replaced in it by the next chapter in
  // line (see lib/dayplan's dynamic replacement) — so the day's
  // figures are done (planned-pool cards worked today, the plan
  // model's todayServed) plus the set still to do, NOT the set
  // intersected with today's activity: a finished card has already
  // rolled out of the set, so intersecting would never count it.
  // Both halves move the moment a card is read or marked.
  const tdThDone = planModel.todayServed.theory;
  const tdQDone = planModel.todayServed.questions;
  const tdThTotal = tdThDone + (focusPlan?.theory.length ?? 0);
  const tdQTotal = tdQDone + (focusPlan?.questions.length ?? 0);
  const tdTotal = tdThTotal + tdQTotal;
  const tdDone = tdThDone + tdQDone;
  const tdPct = tdTotal ? Math.round((tdDone / tdTotal) * 100) : null;
  // Net accuracy needed for the target: net accuracy is the score
  // percent itself, so 250/300 ≈ 83% net (≈87% raw correct rate).
  const needPct = Math.round((PLAN_TARGET / 300) * 100);
  // ---- daily performance meter: today's PYQ attempts AND Random
  // Questions pooled — the meter resets at the start of each day. PYQ
  // outcomes come from the server's per-day attempt store (right vs
  // not correct, Still-shaky skips included as not correct); Random
  // outcomes come from today's per-day counters. The projected score
  // unlocks only when both per-kind daily minimums are met (50
  // PYQ attempts AND 75 Random Questions today — any higher counts
  // work too, but one kind cannot cover the other's shortfall)
  // AND the clock reaches the 10 PM reveal; before that the score
  // stays hidden.
  const todayAtt = p.attemptDays.find((d) => d.day === p.today.day) ?? { a: 0, c: 0 };
  const dAtt = todayAtt.a;
  const dGot = todayAtt.c;
  const rAtt = p.today.randAnswered;
  const rGot = p.today.randCorrect;
  const cAtt = dAtt + rAtt;
  const cGot = dGot + rGot;
  const dRate = cAtt ? cGot / cAtt : 0;
  const dProj = 2 * 150 * dRate - 0.66 * 150 * (1 - dRate);
  const dProjR = Math.round(dProj);
  const minsMet = dAtt >= PROJ_PYQ_MIN && rAtt >= PROJ_RAND_MIN;
  const pyqLeft = Math.max(0, PROJ_PYQ_MIN - dAtt);
  const randLeft = Math.max(0, PROJ_RAND_MIN - rAtt);
  const revealed = now.getHours() >= REVEAL_HOUR;
  const showProj = minsMet && revealed;
  // Displayed accuracies are NET (ESE marking — can go below 0%);
  // dRate above stays the raw correct rate because the projection
  // formula applies the marking itself.
  const todayAccPct = netAccuracy(cGot, cAtt);
  const pyqAccPct = netAccuracy(dGot, dAtt);
  const randAccPct = netAccuracy(rGot, rAtt);
  // ---- accuracy tracker Today: EVERY question attempted today — each
  // PYQ attempt (re-attempting the same card counts again, not just the
  // first try) plus every Random Question answered today, from the
  // server's per-day attempt-event log. Deliberately separate from the
  // meter's figures above, which keep the latest verdict per card.
  const todayEv = p.attemptEventDays.find((d) => d.day === p.today.day) ?? { a: 0, c: 0 };
  const evAtt = todayEv.a;
  const evGot = todayEv.c;
  const evAccPct = netAccuracy(evGot, evAtt);
  // ---- accuracy tracker: all time from every PYQ card ever marked
  // (30-question gate), best day from days with 5+ attempts so a lucky
  // 1-of-1 day never counts as the best. Every tracker accuracy is
  // NET (ESE marking — can go below 0%); "best" is the highest net.
  const allNetPct = netAccuracy(data.pyqGot, data.pyqAtt);
  const bestDay = useMemo(() => {
    let best: { day: string; a: number; c: number; pct: number } | null = null;
    for (const d of p.attemptDays) {
      if (d.a < 5) continue;
      const pct = netAccuracyOr0(d.c, d.a);
      if (!best || pct > best.pct || (pct === best.pct && d.a > best.a)) {
        best = { day: d.day, a: d.a, c: d.c, pct };
      }
    }
    return best;
  }, [p.attemptDays]);
  // ---- segregated accuracy tracker: PYQ and Random kept apart.
  // Each kind's Today + by-day history read its own per-kind attempt-
  // event aggregates from the server (attempt_events split by kind);
  // PYQ all-time / best day keep their established bases (marks and
  // latest-verdict outcomes), Random all-time is the saved rand
  // totals and its best day is computed from its own event days with
  // the same 5-attempt gate.
  const pyqEventDays = p.attemptEventDaysPyq ?? [];
  const randEventDays = p.attemptEventDaysRandom ?? [];
  const pyqTodayEv = pyqEventDays.find((d) => d.day === p.today.day) ?? { a: 0, c: 0 };
  const randTodayEv = randEventDays.find((d) => d.day === p.today.day) ?? { a: 0, c: 0 };
  const pyqTodayPct = netAccuracy(pyqTodayEv.c, pyqTodayEv.a);
  const randTodayPct = netAccuracy(randTodayEv.c, randTodayEv.a);
  const randAllPct = netAccuracy(p.rand.c, p.rand.a);
  const pyqHistDays = useMemo(() => [...pyqEventDays].reverse().slice(0, 8), [pyqEventDays]);
  const randHistDays = useMemo(() => [...randEventDays].reverse().slice(0, 8), [randEventDays]);
  const randBestDay = useMemo(() => {
    let best: { day: string; a: number; c: number; pct: number } | null = null;
    for (const d of randEventDays) {
      if (d.a < 5) continue;
      const pct = netAccuracyOr0(d.c, d.a);
      if (!best || pct > best.pct || (pct === best.pct && d.a > best.a)) {
        best = { day: d.day, a: d.a, c: d.c, pct };
      }
    }
    return best;
  }, [randEventDays]);
  // ---- overall accuracy (the third tracker tab): both kinds
  // combined, on the combined attempt-event days. All time combines
  // the two kinds' own all-time bases — every PYQ card ever marked
  // plus every Random Question ever answered.
  const overallHistDays = useMemo(
    () => [...p.attemptEventDays].reverse().slice(0, 8),
    [p.attemptEventDays],
  );
  const overallBestDay = useMemo(() => {
    let best: { day: string; a: number; c: number; pct: number } | null = null;
    for (const d of p.attemptEventDays) {
      if (d.a < 5) continue;
      const pct = netAccuracyOr0(d.c, d.a);
      if (!best || pct > best.pct || (pct === best.pct && d.a > best.a)) {
        best = { day: d.day, a: d.a, c: d.c, pct };
      }
    }
    return best;
  }, [p.attemptEventDays]);
  const overallAttAll = data.pyqAtt + p.rand.a;
  const overallGotAll = data.pyqGot + p.rand.c;
  const overallAllPct = netAccuracy(overallGotAll, overallAttAll);
  const ACC_TABS = ["overall", "pyq", "random"] as const;
  type AccTab = (typeof ACC_TABS)[number];
  const [accTab, setAccTab] = useState<AccTab>("overall");
  const accIdx = accTab === "overall" ? 0 : accTab === "pyq" ? 1 : 2;
  const goAcc = (i: number) => {
    const t = ACC_TABS[Math.max(0, Math.min(ACC_TABS.length - 1, i))];
    if (t) setAccTab(t);
  };
  const accTouchX = useRef<number | null>(null);
  const dayLabel = (s: string) =>
    dateFromStr(s).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  const covPct = Math.round((data.done / ALL.length) * 100);
  const start = dateFromStr(p.planStart);
  const totalDays = Math.max(1, Math.round((dayStart(EXAM_DATE).getTime() - dayStart(start).getTime()) / 86400000));
  const elapsedDays = Math.max(0, Math.min(totalDays, Math.round((dayStart(now).getTime() - dayStart(start).getTime()) / 86400000)));
  const expPct = Math.round((elapsedDays / totalDays) * 100);
  // Pace is measured against the three-round plan: passes done of
  // all the passes the plan needs, against the share of plan days
  // elapsed.
  const actPct = passPct;
  const onTrack = actPct >= expPct;

  const subjTotalsThQ = useMemo(() => {
    const totals: Record<string, { th: number; q: number }> = {};
    for (const cc of props.cards) {
      if (cc.subj === "Unclassified") continue;
      const t = totals[cc.subj] ?? (totals[cc.subj] = { th: 0, q: 0 });
      if (cc.kind === "theory") t.th++;
      else if (cc.kind === "pyq") t.q++;
    }
    return totals;
  }, [props.cards]);

  const todayLabel = now.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

  // ---- dashboard-design header (Dashboard design only): the greeting
  // the Lumio reference opens with, worded from the deck's own facts —
  // days to the exam and today's plan focus — plus its two actions.
  const hourNow = now.getHours();
  const greeting = hourNow < 12 ? "Good morning" : hourNow < 17 ? "Good afternoon" : "Good evening";
  const startTodaySet = () => {
    if (focusPlan && focusPlan.theory.length + focusPlan.questions.length > 0) {
      props.onDaySet(
        [...focusPlan.theory.map((c) => c.id), ...focusPlan.questions.map((c) => c.id)],
        `Today's set · ${focusPlan.subjLabel}`,
      );
    } else {
      props.onSubjectBlock(focusKey);
    }
  };

  // ---- reference-dashboard grid data (Dashboard design only): the
  // six reference analytics cards fed with the deck's live numbers.
  // The grid remounts whenever animKey changes — that is what the
  // "Replay animation" button drives (count-ups, sparkline draw,
  // dot fill and bar growth all run on mount).
  const [animKey, setAnimKey] = useState(0);
  // ---- interactive-grid data (Dashboard design only): the original
  // plan layout (planned sets as first laid out — see lib/dayplan)
  // drives the planned-vs-completed figures for the Daily plan
  // popovers and the Daily progress bars; the last 7 days' completed
  // counts (theory read + questions marked per day, from the server's
  // per-day activity; today read off today's counters) drive the
  // Cards-completed sparkline, its tooltips and its detail view.
  const origDays = useMemo(() => originalLayout(p, props.cards), [p, props.cards]);
  const dayCounts = useMemo(() => {
    const byDay = new Map(
      p.recentDays.map((d) => [
        d.day,
        { theory: d.theoryIds.length, questions: d.questionIds.length },
      ]),
    );
    byDay.set(p.today.day, {
      theory: p.today.theoryIds.length,
      questions: p.today.questionIds.length,
    });
    const out: { dow: string; label: string; theory: number; questions: number; total: number }[] = [];
    for (let off = -6; off <= 0; off++) {
      const dt = new Date(planModel.today);
      dt.setDate(dt.getDate() + off);
      const c = byDay.get(dayStrOf(dt)) ?? { theory: 0, questions: 0 };
      out.push({
        dow: dt.toLocaleDateString("en-GB", { weekday: "narrow" }),
        label:
          (off === 0 ? "Today · " : "") +
          dt.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }),
        theory: c.theory,
        questions: c.questions,
        total: c.theory + c.questions,
      });
    }
    return out;
  }, [p, planModel.today]);
  const fxSubjRows = SUBJ_LIST.map((k) => {
    const t = subjTotalsThQ[k];
    if (!t) return null;
    const total = t.th + t.q;
    const dn = (data.perTh[k] ?? 0) + (data.perQ[k] ?? 0);
    return {
      name: SUBJ_TOTALS[k]?.name ?? k,
      done: dn,
      total,
      pct: total ? Math.round((dn / total) * 100) : 0,
    };
  }).filter((r): r is NonNullable<typeof r> => !!r && r.total > 0);
  const fxSitRows = [
    {
      key: "theory",
      title: "Theory cards",
      sub: `${TOTAL_THEORY} cards · ${data.th} read`,
      pct: Math.round((TOTAL_THEORY / ALL.length) * 100),
      count: TOTAL_THEORY,
    },
    {
      key: "pyq",
      title: "PYQ questions",
      sub: `${fmtNum(TOTAL_PYQ)} questions, 2017–2026`,
      pct: Math.round((TOTAL_PYQ / ALL.length) * 100),
      count: TOTAL_PYQ,
    },
    {
      key: "uncovered",
      title: "Uncovered",
      sub: `${data.uncTouched} cards still untouched`,
      pct: Math.round((TOTAL_UNCOVERED / ALL.length) * 100),
      count: TOTAL_UNCOVERED,
    },
    {
      key: "uploaded",
      title: "Uploaded cards",
      sub: `${upTotal} cards you added`,
      pct: Math.round((upTotal / ALL.length) * 100),
      count: upTotal,
    },
  ];
  // Up to 30 days ahead: the Daily plan card's range dropdown
  // (Daywise 1 / Weekwise 7 / Fortnight 14 / Monthwise 30) slices
  // this list in DashGrid. Planned counts and the focus label come
  // from the LIVE three-round layout (today onward — see
  // lib/dayplan), so every tab shows the current plan's days: one
  // focus subject per day at the ~3× three-round quota, the next
  // subject added only once the focus subject's cards run short of
  // the quota. Each column carries the day's focus subject
  // (subjName — the dominant subject) and its full mix label
  // (mixLabel — "Name + N more" on a spill day), so the tabs name
  // the focus the same way the Daywise planner does. Today's column is measured
  // against the day's fixed quota (passes left ÷ days left — the
  // thTarget / qTarget above) with tdDone completed against it:
  // NOT done + the still-to-do set, which grows every time a
  // finished card is replaced in the live set and so read as a
  // target that kept moving (109 cards at 18:35, 137 by the
  // evening, against a ~61-card quota). DashGrid scales the dot
  // columns and the axis to the largest planned day in view; a
  // future day's pass over its set hasn't happened yet by
  // definition, so its completed stays 0.
  const fxPlanCols = Array.from({ length: 30 }, (_, i) => {
    const d = planModel.future[i];
    const orig = origDays[planModel.todayIdx + i];
    const date = d?.date ?? orig?.date;
    const completed = i === 0 && d ? tdDone : 0;
    return {
      lab: (i + 1) % 3 === 0 ? `D${planModel.todayIdx + i + 1}` : "",
      dayNum: planModel.todayIdx + i + 1,
      dayLab: i === 0 ? `Today · Day ${planModel.todayIdx + 1}` : `Day ${planModel.todayIdx + i + 1}`,
      dateLab: date
        ? date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })
        : "",
      subjName: d?.subjName ?? orig?.subjName ?? "",
      mixLabel: d?.subjLabel ?? orig?.subjLabel ?? "",
      plannedT: d ? (i === 0 ? thTarget : d.theory.length) : (orig?.theory.length ?? 0),
      plannedQ: d ? (i === 0 ? qTarget : d.questions.length) : (orig?.questions.length ?? 0),
      completed,
      ids: d ? [...d.theory.map((c) => c.id), ...d.questions.map((c) => c.id)] : [],
      setLabel: `Day ${planModel.todayIdx + i + 1} · ${d?.subjLabel ?? orig?.subjName ?? ""}`,
    };
  });
  // Recent activity rows, grouped from the server's per-day activity
  // (theory cards read / question cards marked, by card id) into
  // subject · type groups — newest day first, biggest group first —
  // exactly the reference card's shape ("Fluid Mechanics · Theory",
  // "Yesterday", +6). Uploaded-card ids have no core subject and are
  // skipped.
  const fxRecent = (() => {
    const groups = new Map<
      string,
      { day: string; subj: string; kind: "theory" | "questions"; n: number }
    >();
    for (const d of p.recentDays) {
      const add = (ids: number[], kind: "theory" | "questions") => {
        for (const id of ids) {
          const c = byId[id];
          if (!c) continue;
          const key = `${d.day}|${c.subj}|${kind}`;
          const g = groups.get(key) ?? { day: d.day, subj: c.subj, kind, n: 0 };
          g.n += 1;
          groups.set(key, g);
        }
      };
      add(d.theoryIds, "theory");
      add(d.questionIds, "questions");
    }
    const yest = new Date(planModel.today);
    yest.setDate(yest.getDate() - 1);
    const yestStr = dayStrOf(yest);
    return [...groups.values()]
      .sort((a, b) => (a.day === b.day ? b.n - a.n : a.day < b.day ? 1 : -1))
      .slice(0, 3)
      .map((g) => ({
        letter: g.kind === "theory" ? "T" : "Q",
        title: `${SUBJ_TOTALS[g.subj]?.name ?? g.subj} · ${g.kind === "theory" ? "Theory" : "Questions"}`,
        sub: g.day === p.today.day ? "Today" : g.day === yestStr ? "Yesterday" : dayLabel(g.day),
        plus: g.n,
      }));
  })();
  // Daily progress bars carry a value for EVERY metric the card's
  // dropdown offers; DashGrid picks the selected one and rescales.
  // Past days and today read the server's per-day stores: cards /
  // questions / theory from the per-day activity (theory read +
  // questions marked), questions attempted from the per-day PYQ
  // outcomes (latest verdict per card), attempts + accuracy from
  // the per-day attempt-event log (every attempt, Random included).
  // Future days show the live three-round layout's planned counts for
  // the count metrics (accuracy has no future value — 0 until attempted).
  const actByDay = new Map(
    p.recentDays.map((d) => [
      d.day,
      { theory: d.theoryIds.length, questions: d.questionIds.length },
    ]),
  );
  actByDay.set(p.today.day, {
    theory: p.today.theoryIds.length,
    questions: p.today.questionIds.length,
  });
  const attByDay = new Map(p.attemptDays.map((d) => [d.day, d]));
  const evFullByDay = new Map(p.attemptEventDays.map((d) => [d.day, d]));
  const fxBars = [-2, -1, 0, 1, 2, 3].map((off) => {
    const n = planModel.todayIdx + off + 1;
    const label = n >= 1 ? `Day ${n}` : "—";
    const dt = new Date(planModel.today);
    dt.setDate(dt.getDate() + off);
    const dayLab =
      `${off === 0 ? "Today · " : ""}${label} · ` +
      dt.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
    const orig = origDays[planModel.todayIdx + off];
    // Future bars plan from the LIVE three-round layout (the original
    // layout only ever described the single-round plan); past days
    // and today keep the original layout's planned counts, which are
    // the plan those days were set under.
    const fut = off > 0 ? planModel.future[off] : undefined;
    const plannedT = fut ? fut.theory.length : orig ? orig.theory.length : 0;
    const plannedQ = fut ? fut.questions.length : orig ? orig.questions.length : 0;
    const planned = plannedT + plannedQ;
    if (off > 0) {
      return {
        label,
        kind: "future" as const,
        dayLab,
        completed: 0,
        planned,
        plannedT,
        plannedQ,
        metrics: {
          cards: planned,
          questions: plannedQ,
          theory: plannedT,
          qattempted: plannedQ,
          attempts: planned,
          accuracy: 0,
        },
      };
    }
    const ds = dayStrOf(dt);
    const act = actByDay.get(ds) ?? { theory: 0, questions: 0 };
    const att = attByDay.get(ds) ?? { a: 0, c: 0 };
    const ev = evFullByDay.get(ds) ?? { a: 0, c: 0 };
    return {
      label,
      kind: off === 0 ? ("today" as const) : ("done" as const),
      dayLab,
      completed: act.theory + act.questions,
      planned,
      plannedT,
      plannedQ,
      metrics: {
        cards: act.theory + act.questions,
        questions: act.questions,
        theory: act.theory,
        qattempted: att.a,
        attempts: ev.a,
        accuracy: netAccuracyOr0(ev.c, ev.a),
      },
    };
  });
  // ---- clean-cover layering: a KPI strip plus three labelled
  // sections (Today / Study / Progress) with summary-first
  // disclosure. Nothing is removed — every card that used to stack
  // on the cover still renders, inside its section or clubbed into
  // a neighbour (the hero + gauge became the heading strip, the
  // countdown + daily targets share one card, Ask AI + Upload stand
  // in their own always-visible tools row); a section header always
  // shows the section's headline values, so a collapsed section
  // still answers its question at a glance and the full cards are
  // one tap away. Open state is view state only (never progress)
  // and is remembered in localStorage so a section the user keeps
  // open stays open. Defaults: Today and Study open; Progress opens
  // automatically when behind pace (a warning is never hidden).
  type SecKey = "today" | "study" | "progress";
  const subjPcts = SUBJ_LIST.map((k) => {
    const t = subjTotalsThQ[k];
    if (!t) return null;
    const tot = t.th + t.q;
    const dn = (data.perTh[k] ?? 0) + (data.perQ[k] ?? 0);
    return { name: SUBJ_TOTALS[k]?.name ?? k, pct: tot ? Math.round((dn / tot) * 100) : 0, tot };
  }).filter((r): r is NonNullable<typeof r> => !!r && r.tot > 0);
  const weakestSubj = subjPcts.length
    ? subjPcts.reduce((a, b) => (b.pct < a.pct ? b : a))
    : null;
  const strongestSubj = subjPcts.length
    ? subjPcts.reduce((a, b) => (b.pct > a.pct ? b : a))
    : null;
  const [secOpen, setSecOpen] = useState<Record<SecKey, boolean>>(() => {
    const dflt: Record<SecKey, boolean> = {
      today: true,
      study: true,
      progress: !onTrack,
    };
    try {
      const raw = window.localStorage.getItem("eseCoverSectionsV1");
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Record<SecKey, boolean>>;
        const pick = (k: SecKey) =>
          typeof parsed[k] === "boolean" ? (parsed[k] as boolean) : dflt[k];
        return { today: pick("today"), study: pick("study"), progress: pick("progress") };
      }
    } catch { /* storage unavailable — defaults apply */ }
    return dflt;
  });
  useEffect(() => {
    try {
      window.localStorage.setItem("eseCoverSectionsV1", JSON.stringify(secOpen));
    } catch { /* view state only — losing it costs nothing */ }
  }, [secOpen]);
  const toggleSec = (k: SecKey) => setSecOpen((s) => ({ ...s, [k]: !s[k] }));
  const openSecAndScroll = (k: SecKey) => {
    setSecOpen((s) => ({ ...s, [k]: true }));
    requestAnimationFrame(() => {
      document
        .getElementById(`cov-sec-${k}-head`)
        ?.scrollIntoView({ behavior: REDUCED_MOTION ? "auto" : "smooth", block: "start" });
    });
  };

  const fxFeatHead = onTrack
    ? "You’re on track."
    : `You’re ${expPct - actPct} point${expPct - actPct === 1 ? "" : "s"} behind pace.`;
  const fxFeatBody = onTrack
    ? `${actPct}% covered against ${expPct}% expected by today. Today’s ${focusName} set keeps the streak going.`
    : `${actPct}% covered against ${expPct}% expected. Finishing today’s ${focusName} set closes the gap.`;

  // ---- deck heading strip: the old full-height "ESE Civil" hero
  // card, clubbed with the overall-progress gauge card into one slim
  // strip at the heading of the cover. Every figure the two cards
  // carried is still here — the deck chips, the five card counts and
  // overall completion (percent, mini bar, cards completed) — just
  // in one line instead of two large cards. It keeps the cov-headline
  // class so the Dashboard / palette feature styling (gradient,
  // frost, chip colours) that belonged to the hero card applies to
  // the strip unchanged; .cov-deckstrip only re-shapes it.
  const deckStrip = (
    <div
      className="cov-card cov-headline cov-deckstrip"
      aria-label="ESE Civil deck — card counts and overall progress"
    >
      <span className="ds-chips">
        <span className="cov-chip solid">
          <span className="dot" aria-hidden="true">●</span>ESE 2027 · Paper-II Civil
        </span>
        <span className="cov-chip">PYQs 2017–2026</span>
        <span className="cov-chip">v3 deck</span>
      </span>
      <span className="ds-counts">
        <span><b>88</b>Theory cards</span>
        <span><b>1,500</b>PYQ questions</span>
        <span><b>0</b>Uncovered</span>
        <span><b>1,588</b>Total cards</span>
        <span><b>{upTotal}</b>Uploaded cards</span>
      </span>
      <span className="ds-overall">
        <span className="ds-pct">
          <CountUp target={overall} />
          <small>%</small>
        </span>
        <span className="ds-bar" aria-hidden="true"><i style={{ width: overall + "%" }} /></span>
        <span className="ds-lab">
          {data.done} of {fmtNum(ALL.length)} cards completed — theory read plus questions marked “Got it”
        </span>
      </span>
    </div>
  );
  return (
    <section id="coverView" aria-label="Cover — deck dashboard">
      {props.designPref === "dashboard" ? (
        <>
          {/* Reference header: top bar (logo · pill nav · mode
              toggle), hello block, palette chips row, replay. */}
          <div className="dash-topbar">
            <DashboardNav
              label="Dashboard sections"
              items={[
                { key: "overview", label: "Overview", active: true },
                { key: "theory", label: "Theory", onClick: props.onTheory },
                { key: "questions", label: "Questions", onClick: props.onQuestions },
                { key: "random", label: "Random", onClick: props.onRandom },
                { key: "browse", label: "Browse", onClick: props.onBrowse },
                { key: "madeeasy", label: "Made Easy", onClick: props.onMadeEasy },
                { key: "notes", label: "Notes", onClick: props.onNotes },
              ]}
            />
            <ThemeToggle value={props.themePref} onChange={props.api.setTheme} />
          </div>
          <div className="dash-greet">
            <div className="dash-greet-main">
              <h2>{greeting}.</h2>
              <p>
                ESE 2027 · Paper-II Civil — {daysLeft} days to the exam. Today's focus is {focusKey},{" "}
                {focusName}, with {tdThTotal} theory cards and {tdQTotal} questions.
              </p>
            </div>
            <div className="dash-greet-actions">
              <button type="button" className="dash-act ghost" onClick={props.onAsk}>
                Ask AI
              </button>
              <button type="button" className="dash-act solid" onClick={startTodaySet}>
                Start today's set
              </button>
            </div>
          </div>
          <div className="dash-chipsrow">
            <DesignToggle value={props.designPref} onChange={props.api.setDesign} />
            <FluidColorToggle
              value={props.fluidAccent}
              value2={props.fluidAccent2}
              recents={props.fluidRecents}
              onCommit={props.api.setFluidColor}
              onClear={() => props.api.setFluidColor("")}
              onPreview={props.api.previewFluidColor}
            />
          </div>
          <div className="dash-replayrow">
            <button type="button" className="dash-replay" onClick={() => setAnimKey((k) => k + 1)}>
              Replay animation
            </button>
          </div>
          {/* Deck heading strip (Dashboard design): the clubbed
              ESE Civil counts + overall progress, at the heading of
              the page above the analytics grid. */}
          <div className="cov-grid cov-strip-top">{deckStrip}</div>
          {/* Focus guard tracker pill at the very top in the
              Dashboard design too — above the analytics grid, so the
              leaving counter and break timer are the first thing seen. */}
          <div className="cov-grid cov-guard-top">
            <FocusGuard api={props.api} />
          </div>
          <DashGrid
            key={animKey}
            done={data.done}
            total={ALL.length}
            covPct={actPct}
            expPct={expPct}
            sparkDays={dayCounts}
            subjRows={fxSubjRows}
            sitRows={fxSitRows}
            planCols={fxPlanCols}
            planRange={p.planRange}
            onPlanRange={props.api.setPlanRange}
            progMetric={p.progMetric}
            onProgMetric={props.api.setProgMetric}
            recent={fxRecent}
            featHead={fxFeatHead}
            featBody={fxFeatBody}
            bars={fxBars}
            onBrowse={props.onBrowse}
            onSitRow={props.onBrowseCategory}
            onOpenDay={props.onDaySet}
            onStartSet={startTodaySet}
          />
        </>
      ) : (
        <div className="cov-themerow">
          <span className="cov-kicker">Theme · Design · Colour scheme (Classic)</span>
          <span style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
            <DesignToggle value={props.designPref} onChange={props.api.setDesign} />
            <ClassicSchemeToggle value={props.cschemePref} onChange={props.api.setCscheme} />
            <ThemeToggle value={props.themePref} onChange={props.api.setTheme} />
          </span>
        </div>
      )}
      <div className="cov-grid">
        {/* Deck heading strip (Classic design): the clubbed ESE
            Civil counts + overall progress as the first row of the
            cover. In the Dashboard design the same strip renders in
            the header block above instead. */}
        {props.designPref !== "dashboard" && deckStrip}

        {/* Focus guard tracker pill pinned to the top of the cover
            (Classic design; the Dashboard design renders the same
            pill above its analytics grid instead) — the site-leaving
            counter (today / this week plus the week's per-day counts,
            saved server-side per leave) and the break timer that
            pauses the counter, visible the moment the cover opens. */}
        {props.designPref !== "dashboard" && (
          <FocusGuard api={props.api} />
        )}

        <div className="cov-card plan-pace-strip" aria-label="Pace">
          <span className={"pace-pill " + (onTrack ? "on" : "behind")}>
            {onTrack ? "✓ On track" : "Behind pace"}
          </span>
          <span className="pace-nums">
            <b>{actPct}%</b> of the {PLAN_ROUNDS}-round plan covered · <b>{expPct}%</b> expected by today · Day{" "}
            {Math.min(elapsedDays + 1, totalDays)} of {totalDays} · {daysLeft} days left
            {!onTrack && (
              <>
                {" "}· <b>{expPct - actPct} pts</b> to make up
              </>
            )}
          </span>
        </div>

        {/* At-a-glance KPI strip: the four numbers the cover answers
            with — today's set, pace, today's accuracy, projected
            score. Each tile is a button that opens its section and
            scrolls to it, so the detail behind every headline stays
            one tap away. */}
        <div className="cov-kpis" role="group" aria-label="At a glance">
          <button type="button" className="cov-kpi" onClick={() => openSecAndScroll("today")}>
            <span className="cov-kpi-lab">Today's set</span>
            <span className="cov-kpi-num">{tdTotal ? `${tdDone} of ${tdTotal}` : "Done"}</span>
            <span className="cov-kpi-sub">
              {tdTotal
                ? `${tdTotal - tdDone} left · ${focusPlan ? daySubjectCountLabel(focusPlan) : ""}${focusPlan && dayRoundLabel(focusPlan) ? ` · ${dayRoundLabel(focusPlan)}` : ""}`
                : "All three rounds covered"}
            </span>
          </button>
          <button
            type="button"
            className={"cov-kpi" + (onTrack ? "" : " warn")}
            onClick={() => openSecAndScroll("progress")}
          >
            <span className="cov-kpi-lab">Pace</span>
            <span className="cov-kpi-num">{actPct}%</span>
            <span className="cov-kpi-sub">
              of {PLAN_ROUNDS} rounds covered · {expPct}% expected · {onTrack ? "on track" : "behind pace"}
            </span>
          </button>
          <button type="button" className="cov-kpi" onClick={() => openSecAndScroll("progress")}>
            <span className="cov-kpi-lab">Accuracy today</span>
            <span className="cov-kpi-num">{evAccPct != null ? `${evAccPct}%` : "—"}</span>
            <span className="cov-kpi-sub">
              {evAtt ? `${evGot} of ${evAtt} attempted today` : "No attempts yet today"}
            </span>
          </button>
          <button type="button" className="cov-kpi" onClick={() => openSecAndScroll("progress")}>
            <span className="cov-kpi-lab">Projected score</span>
            <span className="cov-kpi-num">{showProj ? `${dProjR}` : "—"}</span>
            <span className="cov-kpi-sub">
              {showProj
                ? `of 300 projected · target ${PLAN_TARGET}`
                : minsMet
                  ? "Minimum met · score reveals at 10 PM"
                  : `Needs ${PROJ_PYQ_MIN} PYQ + ${PROJ_RAND_MIN} Random today · reveals 10 PM`}
            </span>
          </button>
        </div>

        {/* Tools row — Ask AI + Upload, always visible in both
            designs. These two cards used to sit inside the collapsed
            "Library & tools" section, so they read as missing; now
            they stand on their own row under the KPI tiles, clubbed
            side by side, with their full copy and actions intact. */}
        <div className="cov-tools">
          <div className="cov-card cov-ask">
            <div>
              <div className="cov-kicker">AI assistant</div>
              <h3>Answers &amp; new questions</h3>
              <div className="cov-sub">
                Ask a doubt in plain words — the answer is pulled from your own notes: the theory cards, formulas,
                data values, IS codes, PYQ explanations and the full notes text, with the source cited. Or name a
                topic and it generates one new practice question from those same notes, with the answer and
                explanation behind a reveal. Nothing else — it doesn't navigate the deck or track your plan.
              </div>
            </div>
            <button type="button" onClick={props.onAsk}>Ask AI →</button>
          </div>

          <div className="cov-card cov-upload">
            <div>
              <div className="cov-kicker">Your files · separate section</div>
              <h3>Uploaded: {upTotal} card{upTotal === 1 ? "" : "s"}</h3>
              <div className="cov-sub">
                {upTotal
                  ? `${upDone} of ${upTotal} completed — from ${upFiles.length} file${upFiles.length === 1 ? "" : "s"} (${upFiles.slice(0, 3).join(", ")}${upFiles.length > 3 ? "…" : ""}). Uploaded cards join study, browse, search and the random pool, counted separately from the core deck.`
                  : "Add cards from your own files — Anki decks (.apkg), Anki/CSV text exports (.csv, .tsv), PDFs and text/markdown (.txt, .md). They land in their own Uploaded section, saved on the server like your progress."}
              </div>
              {upTotal > 0 && (
                <div className="cov-bar" style={{ marginTop: 12 }}>
                  <i style={{ width: upPct + "%" }} />
                </div>
              )}
            </div>
            <div className="cov-uploadbtns">
              <button type="button" onClick={props.onUpload}>Upload</button>
              {upTotal > 0 && (
                <button type="button" className="ghost" onClick={props.onUploaded}>
                  Study uploaded →
                </button>
              )}
            </div>
          </div>
        </div>

        <div
          className={"cov-sec" + (secOpen.today ? "" : " sec-closed")}
          id="cov-sec-today"
        >
          <SecHead
            sec="today"
            label="Today"
            summary={
              tdTotal
                ? `Daywise plan · ${tdThTotal} theory + ${tdQTotal} questions · ${focusPlan ? daySubjectCountLabel(focusPlan) : ""}${focusPlan && dayRoundLabel(focusPlan) ? ` · ${dayRoundLabel(focusPlan)}` : ""} · ${tdDone} of ${tdTotal} done`
                : "Daywise plan · all three rounds covered"
            }
            open={secOpen.today}
            onToggle={() => toggleSec("today")}
          />
          <DaywisePlan
            prog={p}
            cards={props.cards}
            onStartDay={props.onDaySet}
            onSetDailySubjects={(subjects) => props.api.setDailySubjects(p.today.day, subjects)}
          />
        </div>

        {/* Section entry cards — Classic only. In the Dashboard design
            the frosted pill nav in the top bar is the single navigation
            to Theory / Questions / Random / Browse / Made Easy, so these
            cards would duplicate it and are not rendered there. */}
        {props.designPref !== "dashboard" && (
        <div className={"cov-sec" + (secOpen.study ? "" : " sec-closed")} id="cov-sec-study">
          <SecHead
            sec="study"
            label="Study"
            summary={`Theory ${thPct}% read · Questions ${qPct}% “Got it” · Random ${rPct}% net accuracy`}
            open={secOpen.study}
            onToggle={() => toggleSec("study")}
          />
        <div className="cov-tabs" role="group" aria-label="Open a section">
          <button className="cov-tab t-theory" type="button" onClick={props.onTheory}>
            <div className="tk">Tab 01 · Read first</div>
            <div className="tt">Theory</div>
            <div className="tp">
              <b><CountUp target={thPct} suffix="%" /></b>
              <span>{data.th} of 88 cards read</span>
            </div>
            <div className="cov-bar"><i style={{ width: thPct + "%" }} /></div>
            <div className="tgo">Open theory →</div>
          </button>
          <button className="cov-tab t-questions" type="button" onClick={props.onQuestions}>
            <div className="tk">Tab 02 · PYQ practice</div>
            <div className="tt">Questions</div>
            <div className="tp">
              <b><CountUp target={qPct} suffix="%" /></b>
              <span>{fmtNum(data.qGot)} of 1,500 marked “Got it”</span>
            </div>
            <div className="cov-bar"><i style={{ width: qPct + "%" }} /></div>
            <div className="tgo">Open questions →</div>
          </button>
          <button className="cov-tab t-random" type="button" onClick={props.onRandom}>
            <div className="tk">Tab 03 · Generated</div>
            <div className="tt">Random Questions</div>
            <div className="tp">
              <b><CountUp target={rPct} suffix="%" /></b>
              <span>{p.rand.a ? `${p.rand.c} correct of ${p.rand.a} answered · net accuracy` : "No generated questions yet"}</span>
            </div>
            <div className="cov-bar"><i style={{ width: Math.max(0, rPct) + "%" }} /></div>
            <div className="tgo">Generate a question →</div>
          </button>
          <button className="cov-tab t-browse" type="button" onClick={props.onBrowse}>
            <div className="tk">Tab 04 · Find anything</div>
            <div className="tt">Browse / Search</div>
            <div className="tp">
              <b><CountUp target={bPct} suffix="%" /></b>
              <span>of the deck touched so far</span>
            </div>
            <div className="cov-bar"><i style={{ width: bPct + "%" }} /></div>
            <div className="tgo">Browse all 1,588 →</div>
          </button>
        </div>
        </div>
        )}

        {/* Shaky review card — shown in both designs (it is a feature
            entry, not section navigation): the shaky piles (today's,
            and the all-time pile behind the "Still-shaky cards to
            revise" count) with a re-test that clears cards out. */}
        <div className="cov-card cov-shaky">
          <div>
            <div className="cov-kicker">Revision · shaky pile</div>
            <h3>
              {shakyToday.n > 0
                ? `Shaky review — ${shakyToday.n} card${shakyToday.n === 1 ? "" : "s"} to re-test today`
                : shakyAll > 0
                  ? `Shaky review — ${shakyAll} card${shakyAll === 1 ? "" : "s"} still shaky overall`
                  : "Shaky review — nothing shaky"}
            </h3>
            <div className="cov-sub">
              {shakyToday.n > 0 ? (
                <>
                  In today's pile: {shakyParts.join(" · ")}. Questions are re-attempted as
                  they are; theory cards and your uploaded (Anki) cards are tested with a
                  fresh PYQ-style question built around the card's own concept. Answer it
                  right and the card leaves the pile — miss it and it stays here for later.
                  {shakyAll > shakyToday.n && (
                    <>
                      {" "}Another {shakyAll - shakyToday.n} card
                      {shakyAll - shakyToday.n === 1 ? " is" : "s are"} still shaky from
                      earlier days — switch to the review's All-time pile to re-test all{" "}
                      {shakyAll}.
                    </>
                  )}
                </>
              ) : shakyAll > 0 ? (
                <>
                  Nothing new landed shaky today, but {shakyAll} card
                  {shakyAll === 1 ? " is" : "s are"} still marked shaky from earlier days —
                  the “Still-shaky cards to revise” count in your daily targets. They are
                  re-tested from the review's All-time pile: questions re-attempted as they
                  are; theory cards and your uploaded (Anki) cards tested with a fresh
                  PYQ-style question built around the card's own concept. Answer it right
                  and the card leaves the pile for good.
                </>
              ) : (
                <>
                  Every card you get wrong or mark “Still shaky” collects here — today's
                  pile for the day it happens, and the All-time pile until a re-test clears
                  it. Questions are re-attempted as they are; theory cards and your uploaded
                  (Anki) cards are tested with a fresh PYQ-style question built around the
                  card's own concept. Answer it right and the card leaves the pile — miss
                  it and it stays for later.
                </>
              )}
            </div>
          </div>
          {shakyToday.n > 0 || shakyAll > 0 ? (
            <button type="button" onClick={props.onShaky}>Start shaky review →</button>
          ) : (
            <span className="cov-shaky-none">Nothing shaky ✓</span>
          )}
        </div>

        {/* Made Easy entry card — Classic only, like the tab cards
            above: in the Dashboard design the pill nav's "Made Easy"
            item is the entry point. */}
        {props.designPref !== "dashboard" && (
        <div className="cov-card cov-madeeasy">
          <div>
            <div className="cov-kicker">Tab 05 · Made Easy test series</div>
            <h3>Made Easy re-attempts</h3>
            <div className="cov-sub">
              Your two submitted Made Easy tests, now inside the deck: Test-23 GS &amp; Engineering
              Aptitude (100 questions · 120 min) and Test-24 Engineering Discipline (150 questions ·
              180 min). Re-attempt the full test, wrong only (41 / 102) or wrong + skipped (51 / 120) —
              timed at portal pace with +2 / −0.66 marking, palette, mark-for-review, review with your
              original pick, and analytics.
              {props.meInProgress
                ? " A re-attempt is in progress — pick it up where you left off."
                : props.meSubmitted > 0
                  ? ` ${props.meSubmitted} re-attempt${props.meSubmitted === 1 ? "" : "s"} submitted so far.`
                  : ""}
            </div>
          </div>
          <button type="button" onClick={props.onMadeEasy}>
            {props.meInProgress ? "Resume re-attempt →" : "Open Made Easy →"}
          </button>
        </div>
        )}

        {/* Notes entry card — Classic only, like the Made Easy card
            above: in the Dashboard design the pill nav's "Notes"
            item is the entry point. */}
        {props.designPref !== "dashboard" && (
        <div className="cov-card cov-notes">
          <div>
            <div className="cov-kicker">Tab 06 · Full notes</div>
            <h3>Notes — all subject PDFs</h3>
            <div className="cov-sub">
              Your complete notes set, the original PDFs the deck was built from — one per subject,
              from Building Materials to Construction Equipments. Open any subject and read its PDF
              right here, page by page.
              {props.notesCount > 0
                ? ` ${props.notesCount} PDFs · ${props.notesPages} pages in total.`
                : " The PDFs are being brought in — open the tab and they'll be ready."}
            </div>
          </div>
          <button type="button" onClick={props.onNotes}>
            Open notes →
          </button>
        </div>
        )}

        <div
          className={"cov-sec" + (secOpen.progress ? "" : " sec-closed")}
          id="cov-sec-progress"
        >
          <SecHead
            sec="progress"
            label="Progress"
            summary={`${covPct}% covered · weakest ${weakestSubj?.name ?? "—"} ${weakestSubj?.pct ?? 0}% · strongest ${strongestSubj?.name ?? "—"} ${strongestSubj?.pct ?? 0}% · accuracy today ${evAccPct != null ? `${evAccPct}%` : "—"}`}
            open={secOpen.progress}
            onToggle={() => toggleSec("progress")}
          />
        <div className="cov-planhead">
          <span className="ph-k">Exam planner</span>
          <h2>Road to 31 January</h2>
          <span className="ph-r">UPSC ESE 2027 Prelims · Paper-II Civil</span>
        </div>

        {/* Countdown + daily targets clubbed into one card: the
            countdown keeps its tinted plan-count panel as the left
            half (so its Classic peach / Dashboard feature styling
            is unchanged), the daily targets sit beside it. Every
            figure from both cards is kept. */}
        <div className="cov-card plan-road">
          <div className="plan-road-cols">
            <div className="plan-count">
              <div className="cov-kicker">Countdown</div>
              <h3>Days to the exam</h3>
              <div className="plan-days">
                <CountUp target={daysLeft} />
                <small> days left</small>
              </div>
              <div className="plan-exam">
                <b>Sunday 31 January 2027</b>
                <br />
                UPSC ESE 2027 Prelims · Paper-II Civil · 150 questions · 300 marks
                <br />
                <span className="plan-target">Target · 250 / 300</span>
              </div>
            </div>
            <div className="plan-daily">
              <div className="cov-kicker">Daily targets</div>
              <h3>Today's target</h3>
              <div className="plan-bigline">
                {daysLeft > 0 ? (
                  <>
                    {thTarget} theory <span className="dim">+</span> {qTarget} questions <span className="dim">a day</span>
                  </>
                ) : (
                  "Exam day — everything left is today's work"
                )}
              </div>
              <div className="plan-rows">
                <TargetRow label="Theory cards" left={thLeft} target={thTarget} doneToday={thToday} />
                <TargetRow label="PYQ questions" left={qLeft} target={qTarget} doneToday={qToday} />
                {shakyAll > 0 ? (
                  <button
                    type="button"
                    className="plan-row plan-row-btn"
                    onClick={props.onShaky}
                    aria-label={`Still-shaky cards to revise: ${shakyAll} cards — open the shaky review to re-test them`}
                  >
                    <span className="rk">Still-shaky cards to revise — tap to re-test</span>
                    <span className="rv">{shakyAll} {shakyAll === 1 ? "card" : "cards"}</span>
                    <span className="rtick rtick-go" aria-hidden="true">→</span>
                  </button>
                ) : (
                  <div className="plan-row">
                    <span className="rk">Still-shaky cards to revise</span>
                    <span className="rv">0 cards</span>
                    <span className="rtick done" aria-hidden="true">✓</span>
                  </div>
                )}
              </div>
              <div className="plan-note">
                Worked out live for the three-round plan: passes still left in the deck ÷ days left,
                rounded up — every card is covered {PLAN_ROUNDS} times before the exam. Ticks fill in
                as you study today.
              </div>
            </div>
          </div>
        </div>

        <div className="cov-card plan-meter">
          <div className="cov-kicker">Performance meter — today</div>
          <h3>Projected Paper-II score</h3>
          <div className="gwrap">
            <svg viewBox="0 0 200 112" role="img" aria-label="Projected score gauge for today, target 250 of 300">
              <path className="gauge-track" d="M 20 104 A 84 84 0 0 1 180 104" fill="none" strokeWidth="17" strokeLinecap="round" />
              <path
                id="planGaugeArc"
                d="M 20 104 A 84 84 0 0 1 180 104"
                fill="none"
                className="gauge-arc"
                strokeWidth="17"
                strokeLinecap="round"
                strokeDasharray={
                  showProj
                    ? `${(Math.max(0, Math.min(1, dProj / 300)) * 263.9).toFixed(1)} 264`
                    : "0 264"
                }
              />
              <line className="gauge-tick" x1="164.1" y1="67" x2="181.4" y2="57" strokeWidth="3.5" strokeLinecap="round" />
              <text className="gauge-ticklab" x="186" y="50" fontSize="10.5" fontWeight="600" textAnchor="end">250</text>
            </svg>
            <div className="gnum">
              {showProj ? (
                <>
                  <CountUp target={dProjR} />
                  <small> / 300</small>
                </>
              ) : minsMet ? (
                "10 PM"
              ) : todayAccPct != null ? (
                <>
                  <CountUp target={todayAccPct} />
                  <small>% today</small>
                </>
              ) : (
                "–"
              )}
            </div>
            <div className="glab">
              {showProj
                ? "Estimated marks if the real paper goes like today's attempts."
                : minsMet
                  ? "Minimum met — today's score reveals at 10 PM."
                  : cAtt > 0
                    ? `Today's accuracy so far — the score needs ${PROJ_PYQ_MIN} PYQ + ${PROJ_RAND_MIN} Random questions today, and reveals at 10 PM.`
                    : "Resets at the start of each day — today's attempts only."}
            </div>
          </div>
          {showProj ? (
            <>
              <div className="plan-mrows">
                <div className="plan-mrow">
                  <span className="k">Net accuracy — today (PYQ + Random)</span>
                  <span className="v">{todayAccPct}%</span>
                </div>
                <div className="plan-mrow">
                  <span className="k">PYQ — today</span>
                  <span className="v">{dAtt} attempted · {pyqAccPct}% net</span>
                </div>
                <div className="plan-mrow">
                  <span className="k">Random — today</span>
                  <span className="v">{rAtt} answered · {randAccPct}% net</span>
                </div>
                {PLAN_TARGET - dProjR > 0 ? (
                  <div className="plan-mrow">
                    <span className="k">Gap to target</span>
                    <span className="v short">{PLAN_TARGET - dProjR} marks short of 250</span>
                  </div>
                ) : (
                  <div className="plan-mrow">
                    <span className="k">Gap to target</span>
                    <span className="v ahead">{dProjR - PLAN_TARGET} marks above 250</span>
                  </div>
                )}
                <div className="plan-mrow">
                  <span className="k">Accuracy needed for 250</span>
                  <span className="v">≈ {needPct}%</span>
                </div>
              </div>
              <div className="plan-basis">
                Estimate from today's attempts only — not an official score, and it resets tomorrow.
                Basis: {dAtt} PYQ attempts today ({dGot} correct) + {rAtt} Random Questions ({rGot}{" "}
                correct) = {cGot} of {cAtt} correct — net accuracy {todayAccPct}% under ESE marking
                (+2 / −0.66), which can go below 0% when wrong answers outweigh right ones.
                Projected as a 150-question paper, all questions attempted, at +2 / −0.66:
                2 × 150 × rate − 0.66 × 150 × (1 − rate).
              </div>
            </>
          ) : minsMet ? (
            <>
              <div className="plan-nodata">
                <b>Minimum met for today</b> — {cAtt} questions attempted ({dAtt} PYQ · {rAtt} Random).
                <br />
                Your projected score reveals at 10 PM tonight.
              </div>
              <div className="plan-basis">
                The score stays hidden until 10 PM even though today's minimum is done. It pools
                today's PYQ attempts and Random Questions: a correct attempt counts as right; a wrong
                pick — or tapping “Still shaky” without attempting — counts as not correct. At 10 PM
                your combined rate projects a full 150-question paper at +2 / −0.66 marking.
              </div>
            </>
          ) : (
            <>
              <div className="plan-nodata">
                {cAtt === 0 ? (
                  <>
                    <b>Not enough data yet today</b> — the score needs at least {PROJ_PYQ_MIN} PYQ +{" "}
                    {PROJ_RAND_MIN} Random questions today, and reveals at 10 PM.
                    <br />
                    No attempts recorded yet today.
                  </>
                ) : (
                  <>
                    <b>Today so far: {todayAccPct}%</b> — {cGot} correct of {cAtt} attempted today
                    ({dAtt} PYQ · {rAtt} Random).
                    <br />
                    Still needed: {pyqLeft > 0 ? `${pyqLeft} PYQ` : ""}
                    {pyqLeft > 0 && randLeft > 0 ? " + " : ""}
                    {randLeft > 0 ? `${randLeft} Random` : ""} to reach the {PROJ_PYQ_MIN} PYQ +{" "}
                    {PROJ_RAND_MIN} Random minimums. Then the score reveals at 10 PM.
                  </>
                )}
              </div>
              <div className="plan-basis">
                This meter resets every morning and pools today's PYQ attempts and Random Questions:
                a correct attempt counts as right; a wrong pick — or tapping “Still shaky” without
                attempting — counts as not correct. The projected score unlocks at a minimum of{" "}
                {PROJ_PYQ_MIN} PYQ attempts and {PROJ_RAND_MIN} Random Questions today — both
                minimums must be met (any higher counts work too) — and is revealed at 10 PM,
                projecting your combined rate onto a full 150-question paper at +2 / −0.66 marking.
              </div>
            </>
          )}
        </div>

        <div className="cov-card plan-accuracy">
          <div className="cov-kicker">Accuracy tracker</div>
          <h3>Today vs all time vs best</h3>
          <div className="cov-sub" style={{ marginTop: 2 }}>
            Overall accuracy, plus PYQ and Random tracked separately — slide or tap to switch.
            Accuracy is net under ESE marking (+2 correct / −0.66 wrong), so it can go below 0%.
          </div>
          {/* Slidable tabs: a pill tab bar with a sliding indicator,
              and a sliding track holding one panel per view (Overall /
              PYQ / Random). Tabs, dots, arrows and swipe all drive the
              same accTab state. */}
          <div className="acc-tabs acc-tabs-3" role="tablist" aria-label="Accuracy by question type">
            <span
              className="acc-tab-ind"
              aria-hidden="true"
              style={{ transform: `translateX(calc(${accIdx} * (100% + 4px)))` }}
            />
            <button
              type="button"
              role="tab"
              id="acc-tab-overall"
              aria-selected={accTab === "overall"}
              aria-controls="acc-panel-overall"
              aria-label="Overall accuracy"
              className={"acc-tab" + (accTab === "overall" ? " on" : "")}
              onClick={() => setAccTab("overall")}
            >
              Overall
              <span className="acc-tab-sub">{evAtt ? `${evAccPct}% today` : "none today"}</span>
            </button>
            <button
              type="button"
              role="tab"
              id="acc-tab-pyq"
              aria-selected={accTab === "pyq"}
              aria-controls="acc-panel-pyq"
              aria-label="PYQ questions accuracy"
              className={"acc-tab" + (accTab === "pyq" ? " on" : "")}
              onClick={() => setAccTab("pyq")}
            >
              PYQ
              <span className="acc-tab-sub">{pyqTodayEv.a ? `${pyqTodayPct}% today` : "none today"}</span>
            </button>
            <button
              type="button"
              role="tab"
              id="acc-tab-random"
              aria-selected={accTab === "random"}
              aria-controls="acc-panel-random"
              aria-label="Random questions accuracy"
              className={"acc-tab" + (accTab === "random" ? " on" : "")}
              onClick={() => setAccTab("random")}
            >
              Random
              <span className="acc-tab-sub">{randTodayEv.a ? `${randTodayPct}% today` : "none today"}</span>
            </button>
          </div>
          <div
            className="acc-track-wrap"
            onTouchStart={(e) => {
              accTouchX.current = e.touches[0]?.clientX ?? null;
            }}
            onTouchEnd={(e) => {
              const startX = accTouchX.current;
              accTouchX.current = null;
              if (startX == null) return;
              const endX = e.changedTouches[0]?.clientX ?? startX;
              const dx = endX - startX;
              if (dx <= -48) goAcc(accIdx + 1);
              else if (dx >= 48) goAcc(accIdx - 1);
            }}
          >
            <div
              className="acc-track"
              style={{ transform: `translateX(-${accIdx * 100}%)` }}
            >
              <div
                className="acc-panel"
                role="tabpanel"
                id="acc-panel-overall"
                aria-labelledby="acc-tab-overall"
                aria-hidden={accTab !== "overall"}
              >
                <div className="acc-cols">
                  <div className="acc-col-main">
                    <div className="plan-mrows">
                      <div className="plan-mrow">
                        <span className="k">Today — overall</span>
                        <span className="v">
                          {evAtt ? `${evAccPct}% · ${evGot}/${evAtt}` : "—"}
                        </span>
                      </div>
                      <div className="plan-mrow">
                        <span className="k">All time — overall</span>
                        <span className="v">
                          {overallAttAll >= 30
                            ? `${overallAllPct}% · ${overallGotAll}/${overallAttAll}`
                            : "—"}
                        </span>
                      </div>
                      <div className="plan-mrow">
                        <span className="k">Best day — overall</span>
                        <span className="v">
                          {overallBestDay ? `${overallBestDay.pct}% · ${dayLabel(overallBestDay.day)}` : "—"}
                        </span>
                      </div>
                    </div>
                    {overallAttAll < 30 && (
                      <div className="acc-note">
                        All-time overall accuracy appears once 30 questions are marked or answered in
                        total — {overallAttAll} of 30 so far ({data.pyqAtt} PYQ marked · {p.rand.a} Random
                        answered).
                      </div>
                    )}
                    {!overallBestDay && (
                      <div className="acc-note">
                        Best day needs a day with at least 5 attempts overall, so a lucky 1-of-1 doesn't count.
                      </div>
                    )}
                  </div>
                  <div className="acc-col-hist">
                    <div className="acc-histlab">By day — overall</div>
                    {overallHistDays.length === 0 ? (
                      <div className="acc-note">
                        No attempts recorded yet — attempt questions (PYQ or Random) and each day's overall accuracy lands here.
                      </div>
                    ) : (
                      <div className="acc-hist">
                        {overallHistDays.map((d) => {
                          const pct = netAccuracyOr0(d.c, d.a);
                          return (
                            <div className="acc-hrow" key={d.day}>
                              <span className="hd">
                                {dayLabel(d.day)}
                                {d.day === p.today.day ? " · today" : ""}
                              </span>
                              <span className="hb"><i style={{ width: Math.max(0, pct) + "%" }} /></span>
                              <span className="hp">{pct}%</span>
                              <span className="hn">{d.c}/{d.a}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <div className="plan-basis">
                      Overall: Today and the by-day list count every question attempted that day — each
                      PYQ attempt in the Questions tab (trying the same card again counts again) plus
                      every Random Question answered; correct picks are right, wrong picks and “Still
                      shaky” skips are not correct. All time combines every PYQ card you've ever marked
                      with every Random Question you've ever answered; best day uses the day's combined
                      attempts and needs at least 5.
                    </div>
                  </div>
                </div>
              </div>
              <div
                className="acc-panel"
                role="tabpanel"
                id="acc-panel-pyq"
                aria-labelledby="acc-tab-pyq"
                aria-hidden={accTab !== "pyq"}
              >
                <div className="acc-cols">
                  <div className="acc-col-main">
                    <div className="plan-mrows">
                      <div className="plan-mrow">
                        <span className="k">Today — PYQ</span>
                        <span className="v">
                          {pyqTodayEv.a ? `${pyqTodayPct}% · ${pyqTodayEv.c}/${pyqTodayEv.a}` : "—"}
                        </span>
                      </div>
                      <div className="plan-mrow">
                        <span className="k">All time — PYQ</span>
                        <span className="v">
                          {data.pyqAtt >= 30
                            ? `${allNetPct}% · ${data.pyqGot}/${data.pyqAtt}`
                            : "—"}
                        </span>
                      </div>
                      <div className="plan-mrow">
                        <span className="k">Best day — PYQ</span>
                        <span className="v">
                          {bestDay ? `${bestDay.pct}% · ${dayLabel(bestDay.day)}` : "—"}
                        </span>
                      </div>
                    </div>
                    {data.pyqAtt < 30 && (
                      <div className="acc-note">
                        All-time PYQ accuracy appears once 30 PYQ questions are marked — {data.pyqAtt} of 30 so far
                        ({data.pyqGot} “Got it”).
                      </div>
                    )}
                    {!bestDay && (
                      <div className="acc-note">
                        Best day needs a day with at least 5 PYQ attempts, so a lucky 1-of-1 doesn't count.
                      </div>
                    )}
                  </div>
                  <div className="acc-col-hist">
                    <div className="acc-histlab">By day — PYQ only</div>
                    {pyqHistDays.length === 0 ? (
                      <div className="acc-note">
                        No PYQ attempts recorded yet — attempt questions in the Questions tab and each day's PYQ accuracy lands here.
                      </div>
                    ) : (
                      <div className="acc-hist">
                        {pyqHistDays.map((d) => {
                          const pct = netAccuracyOr0(d.c, d.a);
                          return (
                            <div className="acc-hrow" key={d.day}>
                              <span className="hd">
                                {dayLabel(d.day)}
                                {d.day === p.today.day ? " · today" : ""}
                              </span>
                              <span className="hb"><i style={{ width: Math.max(0, pct) + "%" }} /></span>
                              <span className="hp">{pct}%</span>
                              <span className="hn">{d.c}/{d.a}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <div className="plan-basis">
                      PYQ only: Today and the by-day list count every PYQ attempt in the Questions tab —
                      trying the same card again counts again; correct picks are right, wrong picks and
                      “Still shaky” skips are not correct. All time covers every PYQ card you've ever
                      marked; best day uses each day's latest verdict per card.
                    </div>
                  </div>
                </div>
              </div>
              <div
                className="acc-panel"
                role="tabpanel"
                id="acc-panel-random"
                aria-labelledby="acc-tab-random"
                aria-hidden={accTab !== "random"}
              >
                <div className="acc-cols">
                  <div className="acc-col-main">
                    <div className="plan-mrows">
                      <div className="plan-mrow">
                        <span className="k">Today — Random</span>
                        <span className="v">
                          {randTodayEv.a ? `${randTodayPct}% · ${randTodayEv.c}/${randTodayEv.a}` : "—"}
                        </span>
                      </div>
                      <div className="plan-mrow">
                        <span className="k">All time — Random</span>
                        <span className="v">
                          {p.rand.a ? `${randAllPct}% · ${p.rand.c}/${p.rand.a}` : "—"}
                        </span>
                      </div>
                      <div className="plan-mrow">
                        <span className="k">Best day — Random</span>
                        <span className="v">
                          {randBestDay ? `${randBestDay.pct}% · ${dayLabel(randBestDay.day)}` : "—"}
                        </span>
                      </div>
                    </div>
                    {p.rand.a === 0 && (
                      <div className="acc-note">
                        No Random Questions answered yet — answer some in the Random Questions tab and your Random accuracy lands here.
                      </div>
                    )}
                    {p.rand.a > 0 && !randBestDay && (
                      <div className="acc-note">
                        Best day needs a day with at least 5 Random attempts, so a lucky 1-of-1 doesn't count.
                      </div>
                    )}
                  </div>
                  <div className="acc-col-hist">
                    <div className="acc-histlab">By day — Random only</div>
                    {randHistDays.length === 0 ? (
                      <div className="acc-note">
                        No Random attempts recorded yet — answer Random Questions and each day's Random accuracy lands here.
                      </div>
                    ) : (
                      <div className="acc-hist">
                        {randHistDays.map((d) => {
                          const pct = netAccuracyOr0(d.c, d.a);
                          return (
                            <div className="acc-hrow" key={d.day}>
                              <span className="hd">
                                {dayLabel(d.day)}
                                {d.day === p.today.day ? " · today" : ""}
                              </span>
                              <span className="hb"><i style={{ width: Math.max(0, pct) + "%" }} /></span>
                              <span className="hp">{pct}%</span>
                              <span className="hn">{d.c}/{d.a}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <div className="plan-basis">
                      Random only: Today and the by-day list count every Random Question answered that
                      day — generated, fresh-bank and verified-file questions alike; only an exact
                      correct answer counts as right (an MSQ partial score does not). All time is every
                      Random Question you've ever answered; best day needs at least 5 attempts that day.
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="acc-nav" aria-hidden="false">
            <button
              type="button"
              className="acc-arrow"
              aria-label="Show previous accuracy tab"
              disabled={accIdx === 0}
              onClick={() => goAcc(accIdx - 1)}
            >
              ‹
            </button>
            <span className="acc-dots">
              <button
                type="button"
                className={"acc-dot" + (accTab === "overall" ? " on" : "")}
                aria-label="Overall accuracy tab"
                aria-current={accTab === "overall"}
                onClick={() => setAccTab("overall")}
              />
              <button
                type="button"
                className={"acc-dot" + (accTab === "pyq" ? " on" : "")}
                aria-label="PYQ accuracy tab"
                aria-current={accTab === "pyq"}
                onClick={() => setAccTab("pyq")}
              />
              <button
                type="button"
                className={"acc-dot" + (accTab === "random" ? " on" : "")}
                aria-label="Random accuracy tab"
                aria-current={accTab === "random"}
                onClick={() => setAccTab("random")}
              />
            </span>
            <span className="acc-count">{accIdx + 1} / 3</span>
            <button
              type="button"
              className="acc-arrow"
              aria-label="Show next accuracy tab"
              disabled={accIdx === 2}
              onClick={() => goAcc(accIdx + 1)}
            >
              ›
            </button>
          </div>
        </div>

        <div className="cov-card plan-cover">
          <div className="plan-covhead">
            <div>
              <div className="cov-kicker">Targets &amp; progress</div>
              <h3>All 16 subjects</h3>
              <div className="cov-sub">
                One row per subject: what's still to cover, how far through it you are, and the passes
                still to go for three rounds.
              </div>
            </div>
            <div className="plan-covpct">
              <CountUp target={covPct} />
              <small>% covered</small>
            </div>
          </div>
          <div className="cov-sub" style={{ marginTop: 6 }}>
            {fmtNum(data.done)} of {fmtNum(ALL.length)} cards covered — theory read {data.th}/88 · questions
            “Got it” {fmtNum(data.qGot)}/1,500.
          </div>
          <div className="cov-segbar" aria-hidden="true">
            {SUBJ_LIST.map((k, i) => {
              const t = SUBJ_TOTALS[k];
              if (!t) return null;
              const pct = t.total ? Math.round(((data.perSubj[k] ?? 0) / t.total) * 100) : 0;
              const col = SUBJ_COLORS[i % SUBJ_COLORS.length] ?? "#ccc";
              return (
                <div
                  key={k}
                  className="cov-seg"
                  style={{ flex: `${t.total} 1 0`, background: col + "73" }}
                  title={`${t.name} — ${pct}%`}
                >
                  <i style={{ width: pct + "%", background: col }} />
                </div>
              );
            })}
          </div>
          <div className="plan-clist">
            {SUBJ_LIST.map((k, i) => {
              const t = subjTotalsThQ[k];
              if (!t) return null;
              const name = SUBJ_TOTALS[k]?.name ?? k;
              const tot = t.th + t.q;
              const dn = (data.perTh[k] ?? 0) + (data.perQ[k] ?? 0);
              const pct = tot ? Math.round((dn / tot) * 100) : 0;
              const thToGo = t.th - (data.perTh[k] ?? 0);
              const qToGo = t.q - (data.perQ[k] ?? 0);
              const passLeft = subjPassLeft[k] ?? 0;
              const col = SUBJ_COLORS[i % SUBJ_COLORS.length];
              return (
                <div className="plan-crow" key={k}>
                  <span className="cn">
                    <span className="nm">{name}</span>
                    <span className="ct">
                      {pct === 100
                        ? passLeft > 0
                          ? `✓ covered once · ${passLeft} pass${passLeft === 1 ? "" : "es"} to go for ${PLAN_ROUNDS} rounds`
                          : `✓ covered ${PLAN_ROUNDS} times`
                        : `${thToGo} theory · ${qToGo} questions to cover`}
                    </span>
                  </span>
                  <span className="cb"><i style={{ width: pct + "%", background: col }} /></span>
                  <span className="cp">{pct === 100 ? <span className="tick">✓ </span> : null}{pct}%</span>
                </div>
              );
            })}
            {upTotal > 0 && (
              <div className="plan-crow">
                <span className="cn">
                  <span className="nm">Uploaded cards</span>
                  <span className="ct">from your files · counted separately</span>
                </span>
                <span className="cb"><i style={{ width: upPct + "%", background: "#8a7d5a" }} /></span>
                <span className="cp">{upPct === 100 ? <span className="tick">✓ </span> : null}{upPct}%</span>
              </div>
            )}
          </div>
        </div>

        <div className="cov-side">
          <div className="cov-card cov-acc">
            <div className="cov-kicker">{metricView === 0 ? "Session accuracy" : "Deck completed"}</div>
            <div className={"cov-metric" + (swapping ? " swap" : "")}>
              {metricView === 0 ? (
                <>
                  <div className="cov-accnum">
                    {accPct == null ? "—" : <CountUp target={accPct} duration={650} />}
                    {accPct != null && <small>%</small>}
                  </div>
                  <div className="cov-sub">{accSub}</div>
                </>
              ) : (
                <>
                  <div className="cov-accnum">
                    <CountUp target={data.done} duration={650} format={(v) => fmtNum(v)} />
                    <small> / {fmtNum(ALL.length)}</small>
                  </div>
                  <div className="cov-sub">
                    {fmtNum(data.qGot + data.uGot)} questions marked “Got it” · {data.th} theory cards read.
                  </div>
                </>
              )}
            </div>
            <div className="cov-chart">
              <svg viewBox="0 0 300 86" role="img" aria-label={chartLab}>
                <line x1="4" y1="82" x2="290" y2="82" stroke="rgba(244,242,234,.25)" strokeWidth="1.5" />
                <polyline
                  className="cov-line"
                  pathLength={100}
                  points={chartPts.pts}
                  fill="none"
                  stroke="#e3ec9e"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                <circle className="cov-enddot-halo" cx={chartPts.lastX} cy={chartPts.lastY} r="9" fill="rgba(227,236,158,.25)" />
                <circle className="cov-enddot" cx={chartPts.lastX} cy={chartPts.lastY} r="4.5" fill="#e3ec9e" />
              </svg>
            </div>
            <div className="cov-dots" aria-hidden="true">
              <span className={metricView === 0 ? "on" : ""} />
              <span className={metricView === 1 ? "on" : ""} />
            </div>
          </div>

          <div className="cov-card cov-today">
            <div className="td-head">
              <h3>Today</h3>
              <span className="td-date">{todayLabel}</span>
            </div>
            <div className="cov-focus">
              <div className="fl">Current focus</div>
              <div className="ft">{focusKey} — {focusName}</div>
              <div className="fs">{focusSub}</div>
              <button type="button" onClick={() => props.onSubjectBlock(focusKey)}>Start {focusKey} block →</button>
            </div>
            <div className="cov-trows">
              <div className="cov-trow"><span className="k">Theory cards read today</span><span className="v">{thToday}</span></div>
              <div className="cov-trow"><span className="k">Questions marked today</span><span className="v">{qToday}</span></div>
              <div className="cov-trow"><span className="k">Random answered today</span><span className="v">{p.today.randAnswered}</span></div>
              <div className="cov-trow"><span className="k">Random correct today</span><span className="v">{p.today.randCorrect}</span></div>
            </div>
            <div className="cov-tda" aria-label="Today's assignment analytics">
              <div className="tda-head">
                <span className="tda-t">Today's assignment</span>
                <span className="tda-pct">{tdPct != null ? `${tdPct}% done` : "—"}</span>
              </div>
              {tdTotal > 0 ? (
                <>
                  <div className="cov-bar tda-bar"><i style={{ width: (tdPct ?? 0) + "%" }} /></div>
                  <div className="tda-rows">
                    <div className="tda-row">
                      <span className="k">Theory</span>
                      <span className="v">{tdThDone} of {tdThTotal} done · {tdThTotal - tdThDone} left</span>
                    </div>
                    <div className="tda-row">
                      <span className="k">Questions</span>
                      <span className="v">{tdQDone} of {tdQTotal} done · {tdQTotal - tdQDone} left</span>
                    </div>
                    <div className="tda-row">
                      <span className="k">Overall</span>
                      <span className="v">{tdDone} of {tdTotal} done · {tdTotal - tdDone} left</span>
                    </div>
                  </div>
                </>
              ) : (
                <div className="tda-note">Nothing left to assign today — the whole deck is covered.</div>
              )}
            </div>
          </div>
        </div>
        </div>

        <div className="cov-foot">
          Progress is saved on the server and restored when you come back. Generated questions are built only
          from the notes content already in this deck — theory key points, formulas, data values and IS codes.
        </div>
      </div>
    </section>
  );
}

/** Section header for the cover's clean layering: a real button
 *  (focusable, Enter/Space, aria-expanded) whose label carries the
 *  section's headline values — the summary layer that stays visible
 *  while the section's full cards are collapsed. Optional quick
 *  actions sit beside the button so a collapsed section's primary
 *  actions stay one tap away. */
function SecHead({
  sec,
  label,
  summary,
  open,
  onToggle,
  actions,
}: {
  sec: string;
  label: string;
  summary: string;
  open: boolean;
  onToggle: () => void;
  actions?: ReactNode;
}) {
  return (
    <div className="cov-sec-head" id={`cov-sec-${sec}-head`}>
      <button
        type="button"
        className="cov-sec-btn"
        aria-expanded={open}
        aria-controls={`cov-sec-${sec}`}
        onClick={onToggle}
      >
        <span className="cov-sec-lab">{label}</span>
        <span className="cov-sec-sum">{summary}</span>
        <span className={"cov-sec-chev" + (open ? " open" : "")} aria-hidden="true">
          ▾
        </span>
      </button>
      {actions}
    </div>
  );
}

function TargetRow({
  label,
  left,
  target,
  doneToday,
}: {
  label: string;
  left: number;
  target: number;
  doneToday: number;
}) {
  const tick = left <= 0 || doneToday >= target;
  return (
    <div className="plan-row">
      <span className="rk">{label}</span>
      <span className="rv">{left <= 0 ? "complete" : `${target} / day`}</span>
      <span className="rv" style={{ fontWeight: 500, color: "var(--ink-dim)", fontSize: ".84rem" }}>
        done today {doneToday}
      </span>
      <span className={"rtick" + (tick ? " done" : "")} aria-hidden="true">✓</span>
    </div>
  );
}
