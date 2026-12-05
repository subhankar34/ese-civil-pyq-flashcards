// Reference-dashboard analytics grid (Dashboard design only).
//
// The six glass cards of the user's frosted-glass reference (build
// prompt file + the two dark-mode screenshots they sent): Cards
// completed with sparkline, Where your cards sit, Daily plan dot
// matrix, Recent activity, the pace feature card, and Daily progress
// bars. They are clubbed into three cards — one per column stack —
// each keeping its blocks under their own headers: the deck card
// (Cards completed + Where your cards sit), the plan card (Daily
// plan + Recent activity) and the pace card (the pace feature panel
// nested as a gradient block + Daily progress). Nothing was dropped
// in the merge: every figure, chart, dropdown, popover and button
// works exactly as it did as separate cards. Every number is the
// deck's live data (saved progress, the daywise plan model, the
// per-day attempt-event log), never the reference file's demo
// figures.
//
// Entrance animation: the big numbers count up (CountUp), the
// sparkline draws, the dot matrix pops in column by column, the
// "Where your cards sit" segments fill left to right and the bars
// grow — all on mount. The cover's "Replay animation" button
// remounts this grid (key change), which replays the whole sequence.
// Under prefers-reduced-motion the CSS animations are disabled and
// CountUp shows final values immediately.
//
// Interactivity (all live data, no new numbers invented):
// - Cards completed: tapping the card (or its Breakdown chip) opens
//   a detail view — per-subject completion and the last 7 days'
//   completed counts. The sparkline plots those same 7 days; hovering
//   or tapping a point shows that day's completed count in a tooltip.
// - Where your cards sit: each row is a button opening Browse
//   filtered to that category; hovering highlights the row and
//   reveals its card count beside the percentage.
// - Daily plan: hovering a dot column highlights it and pops a
//   tooltip with the day, focus subject and planned vs completed
//   (the LIVE three-round layout — see lib/dayplan.computePlanModel:
//   one focus subject per day, the next subject added only once the
//   focus subject's cards run short of the day's quota); tapping
//   pins the popover, whose button opens that day's live set in
//   Study. The popover names the focus subject and, on a spill day,
//   the day's full mix under it.
// - Daily progress: hovering / tapping a bar shows its day with
//   completed vs planned counts; tapping the Today bar opens
//   today's set. The hatched "Today: N cards" tooltip stays.
// - Daily plan range dropdown (Daywise / Weekwise / Fortnight /
//   Monthwise): slices the 30-day dot matrix, relabels the axis and
//   retotals the header count; Daywise also spells today's set out
//   in a detail block under the single column. Every column is one
//   day of the current one-subject-per-day plan, so all four ranges
//   show the same single-focus days the Daywise planner lays out.
//   The column popover works in every range. The dot columns and the axis scale to the
//   largest planned day in view (today counts its fixed daily
//   quota, not done + the refilling live set), and each column's
//   bottom segment is solid for the completed share — planned vs
//   done at a glance in every range.
// - Daily progress metric dropdown (Cards / Questions / Questions
//   attempted / Theory cards / Accuracy / Attempts): every bar
//   carries all six values (computed in Cover from the per-day
//   stores); switching rescales the y-axis, the bar heights, the
//   Today tooltip and the popover to the chosen metric.
//   Both choices are saved server-side with progress.

import { useEffect, useRef, useState } from "react";
import { fmtNum } from "../lib/deck";
import {
NET_ACCURACY_FLOOR,
PLAN_RANGES,
PROG_METRICS,
type PlanRange,
type ProgMetric,
} from "../lib/progress";
import { CountUp, REDUCED_MOTION } from "../lib/ui";

/** One day of the sparkline / per-day detail: cards completed that
 *  day (theory read + questions marked, from the server's per-day
 *  activity), oldest first, today last. */
export interface SparkDay {
  /** Single-letter weekday for the axis row. */
  dow: string;
  /** "Tue 18 Nov" — with a "Today · " prefix on the last entry. */
  label: string;
  theory: number;
  questions: number;
  total: number;
}
export interface SubjRow {
  name: string;
  done: number;
  total: number;
  pct: number;
}
export interface SitRow {
  /** Browse preset this row opens: theory / pyq / uncovered / uploaded. */
  key: string;
  title: string;
  sub: string;
  /** Share of the deck, percent — drives the % label and segments. */
  pct: number;
  /** Absolute card count, revealed on hover beside the %. */
  count: number;
}
export interface PlanCol {
  /** X label (only every third column carries one). */
  lab: string;
  /** Absolute plan day number (Day 1 = the plan's first day). */
  dayNum: number;
  /** "Today · Day 21" for the first column, "Day 22" onwards. */
  dayLab: string;
  /** "Wed 19 Nov". */
  dateLab: string;
  /** The day's focus subject (the dominant subject of its set) —
   *  under the one-subject-per-day plan this is the subject the day
   *  is built around. */
  subjName: string;
  /** The day's full subject mix label ("Name + N more subjects" on
   *  a day where the next subject was added once the focus subject
   *  ran short); equals subjName on a single-subject day. */
  mixLabel: string;
  /** The day's planned set: for today the fixed daily quota
   *  (theory + questions), for future days the live layout's set. */
  plannedT: number;
  plannedQ: number;
  /** Of the planned set, how many are already done (today only). */
  completed: number;
  /** The day's LIVE set (theory first) — what the popover opens. */
  ids: number[];
  setLabel: string;
}
export interface RecentRow {
  letter: string;
  title: string;
  sub: string;
  plus: number | null;
}
export interface ProgBar {
  label: string;
  kind: "done" | "today" | "future";
  /** "Today · Day 21 · Wed 19 Nov" / "Day 19 · Mon 17 Nov". */
  dayLab: string;
  /** Cards completed that day (theory read + questions marked). */
  completed: number;
  planned: number;
  plannedT: number;
  plannedQ: number;
  /** One value per metric the card's dropdown offers; the grid
   *  renders the selected metric and rescales the axis to it. For
   *  future days the count metrics carry the planned counts and
   *  accuracy is 0 (nothing attempted yet). */
  metrics: Record<ProgMetric, number>;
}

export interface DashGridProps {
  done: number;
  total: number;
  covPct: number;
  expPct: number;
  sparkDays: SparkDay[];
  subjRows: SubjRow[];
  sitRows: SitRow[];
  planCols: PlanCol[];
  /** Daily plan range (saved server-side) + its saver. */
  planRange: PlanRange;
  onPlanRange: (range: PlanRange) => void;
  /** Daily progress metric (saved server-side) + its saver. */
  progMetric: ProgMetric;
  onProgMetric: (metric: ProgMetric) => void;
  recent: RecentRow[];
  featHead: string;
  featBody: string;
  bars: ProgBar[];
  onBrowse: () => void;
  /** Open Browse filtered to a sit-row category (a Study preset). */
  onSitRow: (key: string) => void;
  /** Open one plan day's live set in Study (theory first). */
  onOpenDay: (ids: number[], label: string) => void;
  onStartSet: () => void;
}

/** Catmull-Rom → cubic Bézier smooth path through the points. */
function smoothPath(pts: { x: number; y: number }[]): string {
  if (pts.length < 2) return "";
  const p = (i: number) => pts[Math.max(0, Math.min(pts.length - 1, i))] ?? { x: 0, y: 0 };
  let d = `M${p(0).x.toFixed(1)} ${p(0).y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = p(i - 1);
    const p1 = p(i);
    const p2 = p(i + 1);
    const p3 = p(i + 2);
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += `C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

/** Glass dropdown for the two card chips (Daily plan range, Daily
 *  progress metric) — the same interaction contract as the palette
 *  dropdown: closes on selection, on an outside tap, or on Escape.
 *  The choice itself lives in server-saved progress (props), so it
 *  survives the grid's Replay remount and page reloads. */
function FxSelect<T extends string>({
  ariaLabel,
  valueLabel,
  options,
  value,
  onPick,
}: {
  ariaLabel: string;
  valueLabel: string;
  options: { value: T; label: string }[];
  value: T;
  onPick: (v: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open ]);
  return (
    <div className="fx-dd" ref={rootRef}>
      <button
        type="button"
        className="fx-chipsel fx-ddbtn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${ariaLabel}: ${valueLabel}. Change`}
        onClick={() => setOpen((o) => !o)}
      >
        {valueLabel}{" "}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className="fx-ddmenu" role="listbox" aria-label={ariaLabel}>
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="option"
              aria-selected={value === o.value}
              className={"fx-ddopt" + (value === o.value ? " sel" : "")}
              onClick={() => {
                onPick(o.value);
                setOpen(false);
              }}
            >
              <span>{o.label}</span>
              {value === o.value && (
                <span className="fx-ddtick" aria-hidden="true">✓</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function DashGrid(props: DashGridProps) {
  const [detailOpen, setDetailOpen] = useState(false);
  const [sparkTip, setSparkTip] = useState<number | null>(null);
  const [planHover, setPlanHover] = useState<number | null>(null);
  const [planPin, setPlanPin] = useState<number | null>(null);
  const [barHover, setBarHover] = useState<number | null>(null);
  const [barPin, setBarPin] = useState<number | null>(null);
  // ---- sliding disk: "Where your cards sit" shows ONE category at
  // a time on a sliding track (disk) instead of all four stacked.
  // Auto-advances, pauses on hover / focus / touch, and can be driven
  // by arrows, dots or swipe. Index is view state only.
  const [sitIdx, setSitIdx] = useState(0);
  const [sitPaused, setSitPaused] = useState(false);
  const sitTouchX = useRef<number | null>(null);
  const sitCount = props.sitRows.length;
  const sitIdxSafe = sitCount ? Math.min(sitIdx, sitCount - 1) : 0;
  useEffect(() => {
    if (REDUCED_MOTION || sitPaused || sitCount <= 1) return;
    if (typeof document !== "undefined" && document.hidden) return;
    const iv = setInterval(() => {
      setSitIdx((v) => (v + 1) % sitCount);
    }, 3400);
    return () => clearInterval(iv);
  }, [sitPaused, sitCount]);
  const goSit = (i: number) => setSitIdx(sitCount ? ((i % sitCount) + sitCount) % sitCount : 0);
  // ---- sliding disk: "Recent activity" — same treatment as
  // "Where your cards sit": ONE activity row at a time on a sliding
  // track instead of all three stacked. Auto-advances on its own
  // cadence, pauses on hover / focus / touch, arrows / dots / swipe.
  const [recIdx, setRecIdx] = useState(0);
  const [recPaused, setRecPaused] = useState(false);
  const recTouchX = useRef<number | null>(null);
  const recCount = props.recent.length;
  const recIdxSafe = recCount ? Math.min(recIdx, recCount - 1) : 0;
  useEffect(() => {
    if (REDUCED_MOTION || recPaused || recCount <= 1) return;
    const iv = setInterval(() => {
      setRecIdx((v) => (v + 1) % recCount);
    }, 3800);
    return () => clearInterval(iv);
  }, [recPaused, recCount]);
  const goRec = (i: number) => setRecIdx(recCount ? ((i % recCount) + recCount) % recCount : 0);
  const planActive = planHover ?? planPin;
  const barActive = barHover ?? barPin;
  const barSel = barActive != null ? props.bars[barActive] : undefined;

  // Sparkline geometry (the reference's 160×80 view): seven faint
  // gridlines, the curve mapped from the last 7 days' completed
  // counts (scaled to the busiest day), end dot.
  const days = props.sparkDays.length >= 2 ? props.sparkDays : [];
  const maxCount = Math.max(1, ...days.map((d) => d.total));
  const sPts = days.map((d, i) => ({
    x: 4 + (i * 150) / Math.max(1, days.length - 1),
    y: 74 - (d.total / maxCount) * 62,
  }));
  const lastPt = sPts[sPts.length - 1] ?? { x: 154, y: 74 };
  const tipDay = sparkTip != null ? days[sparkTip] : undefined;
  const tipPt = sparkTip != null ? sPts[sparkTip] : undefined;

  // ---- Daily plan range view: slice the 30-day window to the
  // selected range; the header count is the range's planned total.
  const rangeMeta = PLAN_RANGES.find((r) => r.value === props.planRange) ?? PLAN_RANGES[2];
  const visCols = props.planCols.slice(0, rangeMeta?.days ?? 14);
  const visPlanCol = planActive != null ? visCols[planActive] : undefined;
  const planTotal = visCols.reduce((s, c) => s + c.plannedT + c.plannedQ, 0);
  // ---- Daily plan dot scale: the 12-dot columns and the axis are
  // scaled to the largest planned day IN VIEW (rounded up to a
  // round axis top), so a column's height means the same thing in
  // every range and no realistic day saturates the grid — the old
  // fixed scale filled all 12 dots for anything over 60 cards
  // while its axis stayed stuck at 0–25. Within a column the
  // bottom segment is the completed share (solid dots) and the
  // filled dots above it the planned remainder, so today reads as
  // quota vs completed and every column is a planned-vs-done
  // comparison.
  const planMax = Math.max(1, ...visCols.map((c) => c.plannedT + c.plannedQ));
  const axisTop = planMax <= 10 ? 10 : Math.ceil(planMax / 10) * 10;
  const axisTicks = [axisTop, Math.round((axisTop * 2) / 3), Math.round(axisTop / 3), 0];
  const colDots = visCols.map((c) => {
    const planned = c.plannedT + c.plannedQ;
    const filled =
      planned === 0 ? 0 : Math.max(1, Math.min(12, Math.round((planned / axisTop) * 12)));
    const done = Math.min(filled, Math.round((c.completed / axisTop) * 12));
    return { filled, done };
  });
  const planXLabel = (c: PlanCol, i: number): string => {
    const n = visCols.length;
    if (n === 1) return c.dateLab;
    if (n <= 7) return `D${c.dayNum}`;
    if (n <= 14) return (i + 1) % 3 === 0 ? `D${c.dayNum}` : "";
    return (i + 1) % 5 === 0 ? `D${c.dayNum}` : "";
  };

  // ---- Daily progress metric view: values, axis and formatting
  // follow the selected metric. Accuracy is NET percent under ESE
  // marking, so its axis runs from the −33% floor (every attempt
  // wrong) to 100%; count metrics get a "nice" axis just above the
  // largest bar.
  const metricMeta = PROG_METRICS.find((m) => m.value === props.progMetric) ?? PROG_METRICS[0];
  const barVal = (b: ProgBar) => b.metrics[props.progMetric];
  const maxBarVal = Math.max(0, ...props.bars.map(barVal));
  const yMax =
    props.progMetric === "accuracy"
      ? 100
      : maxBarVal <= 5
        ? 5
        : maxBarVal <= 10
          ? 10
          : Math.ceil(maxBarVal / 5) * 5;
  const yTicks =
    props.progMetric === "accuracy"
      ? [0, 1, 2, 3, 4, 5].map((i) => Math.round(100 - ((100 - NET_ACCURACY_FLOOR) / 5) * i))
      : [0, 1, 2, 3, 4, 5].map((i) => Math.round((yMax / 5) * (5 - i)));
  /** Bar height as a % of the plot: count metrics scale 0→yMax;
   *  accuracy scales NET_ACCURACY_FLOOR→100 so a negative day still
   *  shows a (short) bar instead of a misleading full-height one. */
  const barHeightPct = (v: number) =>
    props.progMetric === "accuracy"
      ? Math.max(3, Math.min(100, ((v - NET_ACCURACY_FLOOR) / (100 - NET_ACCURACY_FLOOR)) * 100))
      : Math.max(3, Math.min(100, (v / yMax) * 100));
  const fmtMetric = (v: number) =>
    props.progMetric === "accuracy" ? `${v}%` : `${v} ${metricMeta?.unit ?? ""}`;
  const barSelVal = barSel ? barVal(barSel) : 0;

  return (
    <div className="fx-grid">
      <div className="fx-col">
        <section
          className="fx-card fx-clickable fx-sit"
          aria-label="Cards completed and where your cards sit"
          onClick={(e) => {
            // The Breakdown chip, the sparkline points and the detail
            // panel itself handle their own clicks.
            if ((e.target as HTMLElement).closest("button, a, .fx-pt, .fx-detail")) return;
            setDetailOpen((v) => !v);
          }}
        >
          <div className="fx-row" style={{ justifyContent: "flex-start", gap: 12 }}>
            <div className="fx-ico" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="4" y="4" width="16" height="16" rx="4" />
                <path d="M8 12l3 3 5-6" />
              </svg>
            </div>
            <span className="fx-lbl">Cards completed</span>
            <span style={{ flex: 1 }} />
            <button
              type="button"
              className="fx-btn"
              aria-expanded={detailOpen}
              onClick={() => setDetailOpen((v) => !v)}
            >
              Breakdown{" "}
              <span className={"fx-chev" + (detailOpen ? " open" : "")} aria-hidden="true">▾</span>
            </button>
          </div>
          <div className="fx-row" style={{ alignItems: "flex-end", marginTop: 10 }}>
            <div>
              <p className="fx-big">
                <CountUp target={props.done} />{" "}
                <span className="of">of {fmtNum(props.total)}</span>
              </p>
              <div className="fx-trend">
                {props.covPct}% covered · {props.expPct}% expected by today
              </div>
            </div>
            <div className="fx-spark">
              <svg viewBox="0 0 160 80" width="100%" role="group" aria-label="Cards completed per day, last 7 days — hover or tap a point for the day's count">
                <g stroke="var(--f-line)">
                  <path d="M12 0V80M35 0V80M58 0V80M81 0V80M104 0V80M127 0V80M150 0V80" />
                </g>
                <defs>
                  <linearGradient id="fxsg" gradientUnits="userSpaceOnUse" x1="4" y1="0" x2="154" y2="0">
                    <stop offset="0" style={{ stopColor: "var(--f-acc)" }} />
                    <stop offset="1" style={{ stopColor: "var(--f-acc3)" }} />
                  </linearGradient>
                </defs>
                <path
                  className="fx-line"
                  d={smoothPath(sPts)}
                  pathLength={100}
                  fill="none"
                  stroke="url(#fxsg)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />
                <circle className="fx-enddot" cx={lastPt.x} cy={lastPt.y} r="5" fill="var(--f-acc3)" />
                {sPts.map((pt, i) => (
                  <g key={i}>
                    <circle
                      className={"fx-ptdot" + (sparkTip === i ? " on" : "")}
                      cx={pt.x}
                      cy={pt.y}
                      r="4"
                    />
                    <circle
                      className="fx-pt"
                      cx={pt.x}
                      cy={pt.y}
                      r="11"
                      tabIndex={0}
                      role="button"
                      aria-label={`${days[i]?.label ?? ""} — ${days[i]?.total ?? 0} cards completed`}
                      onMouseEnter={() => setSparkTip(i)}
                      onMouseLeave={() => setSparkTip(null)}
                      onFocus={() => setSparkTip(i)}
                      onBlur={() => setSparkTip(null)}
                      onClick={(e) => {
                        // No toggle-off here: a tap fires mouseenter
                        // first (which shows the tip), so toggling on
                        // click would instantly hide it again. The tip
                        // clears on mouseleave / blur, or by tapping
                        // another point.
                        e.stopPropagation();
                        setSparkTip(i);
                      }}
                    />
                  </g>
                ))}
              </svg>
              {tipDay && tipPt && (
                <div
                  className="fx-stip"
                  style={(() => {
                    // Anchor the tooltip inside the spark box: points
                    // near an edge align the tooltip to that edge
                    // instead of centring (which would spill past the
                    // card on the right-hand points).
                    const frac = tipPt.x / 160;
                    const top = `${(tipPt.y / 80) * 100}%`;
                    if (frac < 0.34) return { left: 0, top, transform: "translate(0,-135%)" };
                    if (frac > 0.66) return { right: 0, top, transform: "translate(0,-135%)" };
                    return { left: `${frac * 100}%`, top };
                  })()}
                  role="status"
                >
                  <b>{tipDay.total} card{tipDay.total === 1 ? "" : "s"} completed</b>
                  {tipDay.label} · {tipDay.theory} theory · {tipDay.questions} questions
                </div>
              )}
              <div className="fx-days" aria-hidden="true">
                {days.map((d, i) => (
                  <span key={i}>{d.dow}</span>
                ))}
              </div>
            </div>
          </div>
          {detailOpen && (
            <div className="fx-detail">
              <div className="fx-dhead">Completion by subject</div>
              {props.subjRows.map((r) => (
                <div className="fx-drow" key={r.name}>
                  <span className="fx-dname">{r.name}</span>
                  <span className="fx-dbar" aria-hidden="true">
                    <i style={{ width: r.pct + "%" }} />
                  </span>
                  <span className="fx-dnum">
                    {r.done}/{r.total}
                  </span>
                </div>
              ))}
              <div className="fx-dhead" style={{ marginTop: 14 }}>
                Completed per day — last 7 days
              </div>
              {[...days].reverse().map((d) => (
                <div className="fx-drow" key={d.label}>
                  <span className="fx-dname">{d.label}</span>
                  <span className="fx-dmid">
                    {d.theory} theory · {d.questions} questions
                  </span>
                  <span className="fx-dnum">{d.total} done</span>
                </div>
              ))}
              <div className="fx-trend" style={{ marginTop: 10 }}>
                A subject counts a card when its theory is read or a question is marked
                “Got it”; a day counts the theory read and questions marked that day.
              </div>
            </div>
          )}
          <div className="fx-subblock">
            <div className="fx-row">
              <div>
                <div className="fx-lbl">Where your cards sit</div>
                <div className="fx-sub">{fmtNum(props.total)} cards in the deck</div>
              </div>
              <button type="button" className="fx-btn" onClick={props.onBrowse}>
                Browse
              </button>
            </div>
            <div
              className="fx-disk"
              onMouseEnter={() => setSitPaused(true)}
              onMouseLeave={() => setSitPaused(false)}
              onFocus={() => setSitPaused(true)}
              onBlur={() => setSitPaused(false)}
              onTouchStart={(e) => {
                setSitPaused(true);
                sitTouchX.current = e.touches[0]?.clientX ?? null;
              }}
              onTouchEnd={(e) => {
                const start = sitTouchX.current;
                sitTouchX.current = null;
                setSitPaused(false);
                if (start == null) return;
                const end = e.changedTouches[0]?.clientX ?? start;
                const dx = end - start;
                if (Math.abs(dx) > 36) goSit(sitIdxSafe + (dx < 0 ? 1 : -1));
              }}
            >
              <div className="fx-disk-stage">
                <div className="fx-disk-viewport">
                  <div
                    className="fx-disk-track"
                    style={{ transform: `translateX(-${sitIdxSafe * 100}%)` }}
                    aria-live="polite"
                  >
                    {props.sitRows.map((r, ri) => {
                      const filled = Math.max(1, Math.round((r.pct / 100) * 10));
                      const active = ri === sitIdxSafe;
                      return (
                        <div
                          className="fx-disk-slide"
                          key={r.title}
                          aria-hidden={!active}
                        >
                          <button
                            type="button"
                            className="fx-it fx-sitrow fx-disk-card"
                            tabIndex={active ? 0 : -1}
                            aria-label={`${r.title} — ${fmtNum(r.count)} cards, ${r.pct}% of the deck. Open in Browse.`}
                            onClick={() => props.onSitRow(r.key)}
                          >
                            <span className="fx-disk-card-top">
                              <span className="fx-disk-card-title">
                                <b>{r.title}</b>
                                <span className="fx-sub">{r.sub}</span>
                              </span>
                              <span className="fx-disk-pct">{r.pct}%</span>
                            </span>
                            <span className="fx-disk-card-mid">
                              <span className="fx-seg fx-seg-lg" aria-hidden="true">
                                {Array.from({ length: 10 }, (_, i) => (
                                  <i
                                    key={i}
                                    className={i < filled ? "f" : ""}
                                    style={
                                      i < filled && active
                                        ? { animationDelay: `${i * 45}ms` }
                                        : undefined
                                    }
                                  />
                                ))}
                              </span>
                              <span className="fx-disk-count">{fmtNum(r.count)} cards</span>
                            </span>
                            <span className="fx-disk-card-foot">
                              <span>Tap to open in Browse</span>
                              <span aria-hidden="true">→</span>
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
              <div className="fx-disk-nav">
                <button
                  type="button"
                  className="fx-disk-arrow"
                  aria-label="Previous category"
                  onClick={() => goSit(sitIdxSafe - 1)}
                >
                  ‹
                </button>
                <div className="fx-disk-dots" role="tablist" aria-label="Where your cards sit — choose category">
                  {props.sitRows.map((r, i) => (
                    <button
                      key={r.title}
                      type="button"
                      role="tab"
                      aria-selected={i === sitIdxSafe}
                      aria-label={`Show ${r.title}`}
                      className={"fx-disk-dot" + (i === sitIdxSafe ? " on" : "")}
                      onClick={() => goSit(i)}
                    />
                  ))}
                </div>
                <span className="fx-disk-counter" aria-hidden="true">
                  {sitIdxSafe + 1} / {sitCount}
                </span>
                <button
                  type="button"
                  className="fx-disk-arrow"
                  aria-label="Next category"
                  onClick={() => goSit(sitIdxSafe + 1)}
                >
                  ›
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

      <div className="fx-col">
        <section className="fx-card" aria-label="Daily plan and recent activity">
          <div className="fx-plan">
          <div className="fx-row">
            <div>
              <div className="fx-sub">Daily plan · {rangeMeta?.blurb ?? ""}</div>
              <p className="fx-big" style={{ fontSize: 22 }}>
                <CountUp target={planTotal} /> cards
              </p>
            </div>
            <FxSelect
              ariaLabel="Daily plan range"
              valueLabel={rangeMeta?.label ?? "Fortnight"}
              options={PLAN_RANGES}
              value={props.planRange}
              onPick={(v) => {
                props.onPlanRange(v);
                setPlanPin(null);
                setPlanHover(null);
              }}
            />
          </div>
          <div style={{ display: "flex", gap: 10, marginTop: 10 }}>
            <div className="fx-axis" aria-hidden="true">
              {axisTicks.map((t, ti) => (
                <span key={ti}>{t}</span>
              ))}
            </div>
            <div
              className="fx-dots"
              data-n={visCols.length}
              style={{ gridTemplateColumns: `repeat(${Math.max(1, visCols.length)},1fr)` }}
            >
              {visCols.map((c, ci) => (
                <button
                  type="button"
                  className={"fx-dcol" + (planActive === ci ? " on" : "")}
                  key={ci}
                  aria-label={`${c.dayLab}, ${c.dateLab} — focus ${c.subjName}. Planned ${c.plannedT + c.plannedQ} cards, ${c.completed} completed. Activate for details.`}
                  onMouseEnter={() => setPlanHover(ci)}
                  onMouseLeave={() => setPlanHover(null)}
                  onFocus={() => setPlanHover(ci)}
                  onBlur={() => setPlanHover(null)}
                  onClick={() => setPlanPin((p) => (p === ci ? null : ci))}
                >
                  {Array.from({ length: 12 }, (_, r) => {
                    // r = 0 is the top row; filled dots anchor to the
                    // bottom. The bottom `done` dots are solid (the
                    // completed share of the day's plan), the filled
                    // dots above them soft (still to do).
                    const fromBottom = 11 - r;
                    const dots = colDots[ci] ?? { filled: 0, done: 0 };
                    const cls =
                      fromBottom < dots.filled ? (fromBottom < dots.done ? "t f" : "a f") : "";
                    return (
                      <i
                        key={r}
                        className={cls}
                        style={
                          cls
                            ? { animationDelay: `${ci * 45 + fromBottom * 28}ms` }
                            : undefined
                        }
                      />
                    );
                  })}
                </button>
              ))}
            </div>
          </div>
          <div
            className="fx-xl"
            aria-hidden="true"
            style={{ gridTemplateColumns: `repeat(${Math.max(1, visCols.length)},1fr)` }}
          >
            {visCols.map((c, i) => (
              <span key={i}>{planXLabel(c, i)}</span>
            ))}
          </div>
          {props.planRange === "daywise" && visCols[0] && (
            <div className="fx-daydetail">
              <b>
                {visCols[0].dayLab} · {visCols[0].dateLab}
              </b>
              <span>Focus: {visCols[0].subjName}</span>
              {visCols[0].mixLabel && visCols[0].mixLabel !== visCols[0].subjName && (
                <span>Day's set: {visCols[0].mixLabel}</span>
              )}
              <span>
                Planned {visCols[0].plannedT + visCols[0].plannedQ} cards — {visCols[0].plannedT}{" "}
                theory · {visCols[0].plannedQ} questions · {visCols[0].completed} completed so far
              </span>
              <button
                type="button"
                className="fx-popbtn fx-daybtn"
                onClick={() => {
                  const c0 = visCols[0];
                  if (c0) props.onOpenDay(c0.ids, c0.setLabel);
                }}
              >
                Open today's set →
              </button>
            </div>
          )}
          {visPlanCol && (
            <div className="fx-pop" role="status">
              <button
                type="button"
                className="fx-popclose"
                aria-label="Close day details"
                onClick={() => {
                  setPlanPin(null);
                  setPlanHover(null);
                }}
              >
                ×
              </button>
              <b>
                {visPlanCol.dayLab} · {visPlanCol.dateLab}
              </b>
              <span>Focus: {visPlanCol.subjName}</span>
              {visPlanCol.mixLabel && visPlanCol.mixLabel !== visPlanCol.subjName && (
                <span>Day's set: {visPlanCol.mixLabel}</span>
              )}
              <span>
                Planned {visPlanCol.plannedT + visPlanCol.plannedQ} cards — {visPlanCol.plannedT}{" "}
                theory · {visPlanCol.plannedQ} questions
              </span>
              <span>
                Completed {visPlanCol.completed} of {visPlanCol.plannedT + visPlanCol.plannedQ} so far
              </span>
              <button
                type="button"
                className="fx-popbtn"
                onClick={() => props.onOpenDay(visPlanCol.ids, visPlanCol.setLabel)}
              >
                Open this day's set →
              </button>
            </div>
          )}
          </div>
          <div className="fx-subblock">
            <div className="fx-row">
              <span className="fx-lbl">Recent activity</span>
              <span className="fx-sub">View all</span>
            </div>
            {props.recent.length === 0 ? (
              <div className="fx-list">
                <div className="fx-it">
                  <div>
                    <b>No study activity recorded yet</b>
                    <span className="fx-sub">Read theory or mark questions and each day lands here</span>
                  </div>
                </div>
              </div>
            ) : (
              <div
                className="fx-disk"
                onMouseEnter={() => setRecPaused(true)}
                onMouseLeave={() => setRecPaused(false)}
                onFocus={() => setRecPaused(true)}
                onBlur={() => setRecPaused(false)}
                onTouchStart={(e) => {
                  setRecPaused(true);
                  recTouchX.current = e.touches[0]?.clientX ?? null;
                }}
                onTouchEnd={(e) => {
                  const start = recTouchX.current;
                  recTouchX.current = null;
                  setRecPaused(false);
                  if (start == null) return;
                  const end = e.changedTouches[0]?.clientX ?? start;
                  const dx = end - start;
                  if (Math.abs(dx) > 36) goRec(recIdxSafe + (dx < 0 ? 1 : -1));
                }}
              >
                <div className="fx-disk-stage">
                  <div className="fx-disk-viewport">
                    <div
                      className="fx-disk-track"
                      style={{ transform: `translateX(-${recIdxSafe * 100}%)` }}
                      aria-live="polite"
                    >
                      {props.recent.map((a, i) => (
                        <div className="fx-disk-slide" key={i} aria-hidden={i !== recIdxSafe}>
                          <div className="fx-it fx-recent-card">
                            <div className="fx-recent-main">
                              <div className="fx-av fx-recent-av" aria-hidden="true">{a.letter}</div>
                              <div className="fx-recent-text">
                                <b>{a.title}</b>
                                <span className="fx-sub">{a.sub}</span>
                              </div>
                            </div>
                            {a.plus != null && <span className="fx-pos fx-recent-plus">+{a.plus}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="fx-disk-nav">
                  <button type="button" className="fx-disk-arrow" aria-label="Previous activity" onClick={() => goRec(recIdxSafe - 1)}>‹</button>
                  <div className="fx-disk-dots" role="tablist" aria-label="Recent activity — choose item">
                    {props.recent.map((a, i) => (
                      <button
                        key={i}
                        type="button"
                        role="tab"
                        aria-selected={i === recIdxSafe}
                        aria-label={`Show ${a.title}`}
                        className={"fx-disk-dot" + (i === recIdxSafe ? " on" : "")}
                        onClick={() => goRec(i)}
                      />
                    ))}
                  </div>
                  <span className="fx-disk-counter" aria-hidden="true">{recIdxSafe + 1} / {recCount}</span>
                  <button type="button" className="fx-disk-arrow" aria-label="Next activity" onClick={() => goRec(recIdxSafe + 1)}>›</button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      <div className="fx-col">
        <section className="fx-card" aria-label="Pace and daily progress">
          <div className="fx-feat fx-feat-in">
            <div>
              <h2>{props.featHead}</h2>
              <p>{props.featBody}</p>
            </div>
            <button type="button" className="fx-wbtn" onClick={props.onStartSet}>
              Start today’s set
            </button>
          </div>
          <div className="fx-prog fx-subblock">
          <div className="fx-row">
            <div>
              <div className="fx-lbl">Daily progress</div>
              <div className="fx-sub">{metricMeta?.sub ?? ""}</div>
            </div>
            <FxSelect
              ariaLabel="Daily progress metric"
              valueLabel={metricMeta?.label ?? "Cards"}
              options={PROG_METRICS}
              value={props.progMetric}
              onPick={(v) => {
                props.onProgMetric(v);
                setBarPin(null);
                setBarHover(null);
              }}
            />
          </div>
          <div className="fx-chart">
            <div className="fx-ys" aria-hidden="true">
              {yTicks.map((t, i) => (
                <span key={i}>{props.progMetric === "accuracy" ? `${t}%` : t}</span>
              ))}
            </div>
            <div className="fx-bars">
              {props.bars.map((b, i) => {
                const v = barVal(b);
                return (
                  <button
                    type="button"
                    key={i}
                    className={
                      "fx-bar" +
                      (b.kind === "done" ? " d" : b.kind === "today" ? " h" : "") +
                      (barActive === i ? " on" : "")
                    }
                    style={{
                      height: `${barHeightPct(v)}%`,
                      animationDelay: `${i * 70}ms`,
                    }}
                    aria-label={
                      b.kind === "today"
                        ? `${b.dayLab} — ${metricMeta?.label ?? ""}: ${fmtMetric(v)}; ${b.completed} cards completed, ${b.planned} planned. Activate to open today's set.`
                        : `${b.dayLab} — ${metricMeta?.label ?? ""}: ${fmtMetric(v)}; ${b.completed} cards completed, ${b.planned} planned.`
                    }
                    onMouseEnter={() => setBarHover(i)}
                    onMouseLeave={() => setBarHover(null)}
                    onFocus={() => setBarHover(i)}
                    onBlur={() => setBarHover(null)}
                    onClick={() => {
                      if (b.kind === "today") props.onStartSet();
                      else setBarPin((p) => (p === i ? null : i));
                    }}
                  >
                    {b.kind === "today" && <span className="fx-tip">Today: {fmtMetric(v)}</span>}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="fx-bl" aria-hidden="true">
            {props.bars.map((b, i) => (
              <span key={i}>{b.label}</span>
            ))}
          </div>
          {barSel && (
            <div className="fx-pop" role="status">
              <button
                type="button"
                className="fx-popclose"
                aria-label="Close day details"
                onClick={() => {
                  setBarPin(null);
                  setBarHover(null);
                }}
              >
                ×
              </button>
              <b>{barSel.dayLab}</b>
              <span>
                {metricMeta?.label ?? ""}: {fmtMetric(barSelVal)}
              </span>
              <span>
                Completed {barSel.completed} card{barSel.completed === 1 ? "" : "s"} —{" "}
                {barSel.plannedT} theory · {barSel.plannedQ} questions planned ({barSel.planned}{" "}
                total)
              </span>
              {barSel.kind === "today" && <span>Tap the Today bar to open today's set.</span>}
              {barSel.kind === "future" && props.progMetric === "accuracy" && (
                <span>No attempts yet on this day — accuracy appears once questions are attempted.</span>
              )}
              {barSel.kind === "future" && props.progMetric !== "accuracy" && (
                <span>Planned from the daywise plan; completed counts work already done.</span>
              )}
            </div>
          )}
          </div>
        </section>
      </div>
    </div>
  );
}
