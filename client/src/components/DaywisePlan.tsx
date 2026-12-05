// Daywise planner (cover, top — right under the headline, before the
// tab cards): a day-by-day study plan from the plan start to the ESE
// 2027 Prelims Paper-II Civil exam on Sunday 31 January 2027. The plan
// computation itself lives in lib/dayplan (shared with the cover Today
// card's "Current focus" block and the Study screen's current-subject
// chip, so all three always name the same current subject).
//
// Since 2026-11-21 the plan runs the whole deck THREE times before
// the exam (the user's "cover everything thrice"): each day's quota
// is the passes still left ÷ days left, and a card recurs on later
// days until its three passes are done — missed work stays in the
// pool and rolls forward. Since 2026-11-28 each day focuses on ONE
// subject (the user's "one chapter per day", narrowing the earlier
// 3–4-subject cluster): the day's rotation subject (CPM first, one
// subject forward each day) fills the day's quota alone, and the
// next subject is added only once that subject is finished within
// the day — its remaining cards can no longer fill the quota.
// Past days show the set as first laid out under the original
// single-round plan, with done / missed read off the same saved
// progress.
//
// Daily subjects dropdowns (user request, 2026-11-21: "add a dropdown
// to select the daily subjects"): four dropdowns under the rounds
// strip let the user pick today's subjects themselves. The pick is
// saved server-side for today only (see lib/dayplan); today's set
// below is then drawn from the picked subjects at the same quota.
// Clearing the pick (Reset) restores the automatic focus.
//
// Dynamic replacement (user request, 2026-11-25): today's set below
// is the still-to-do set — a chapter finished today is replaced by
// the next one in line at the same daily quota (the computation is
// lib/dayplan's), and the today block says how much is already done
// today so the swap reads as progress, not a reshuffle.

import { useMemo, useState } from "react";
import {
computePlanModel,
dayRoundLabel,
PLAN_ROUNDS,
ROTATION,
type PlanDay,
} from "../lib/dayplan";
import { SUBJ_TOTALS, type Card } from "../lib/deck";
import type { ProgressData } from "../lib/progress";

function fmtDayLong(d: Date): string {
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}

function dayProgress(d: PlanDay, readSet: Set<number>, markedSet: Set<number>) {
  const thDone = d.theory.filter((c) => readSet.has(c.id)).length;
  const qDone = d.questions.filter((c) => markedSet.has(c.id)).length;
  const total = d.theory.length + d.questions.length;
  const doneCount = thDone + qDone;
  return { thDone, qDone, total, doneCount, complete: total === 0 || doneCount === total };
}

interface DaywisePlanProps {
  prog: ProgressData;
  /** The core deck with the user's own subject tags applied, so a
   *  re-tagged question is planned under its corrected subject. */
  cards: Card[];
  /** Open a day's set in Study — theory cards first, then its questions. */
  onStartDay: (ids: number[], label: string) => void;
  /** Save the user's pick of subjects for today (the Daily subjects
   *  dropdowns). An empty list clears the pick back to the planner's
   *  automatic focus. */
  onSetDailySubjects: (subjects: string[]) => void;
}

export function DaywisePlan({ prog, cards, onStartDay, onSetDailySubjects }: DaywisePlanProps) {
  const [expanded, setExpanded] = useState(false);

  const model = useMemo(() => computePlanModel(prog, cards), [prog, cards]);

  const { past, future, readSet, markedSet, work } = model;
  const todayPlan = future[0] ?? null;
  // Collapsed view keeps the list short — today plus the next two
  // days; the "Show the full plan" button below expands in place to
  // every day, past and future. Nothing is dropped, only layered.
  const nextDays = future.slice(1, 3);
  const allDays: { day: PlanDay; when: "past" | "today" | "future" }[] = [
    ...past.map((day) => ({ day, when: "past" as const })),
    ...future.map((day, i) => ({ day, when: i === 0 ? ("today" as const) : ("future" as const) })),
  ];
  const examPassed = model.daysLeft <= 0 && !todayPlan;
  const roundsDone = work.left <= 0 && work.total > 0;

  const todayTotal = todayPlan ? todayPlan.theory.length + todayPlan.questions.length : 0;
  const todayYears = todayPlan
    ? todayPlan.questions
        .map((c) => c.year)
        .filter((y): y is number => y != null)
    : [];
  const todayYearLab = todayYears.length
    ? Math.min(...todayYears) === Math.max(...todayYears)
      ? `ESE ${Math.min(...todayYears)}`
      : `ESE ${Math.min(...todayYears)}–${Math.max(...todayYears)}`
    : "";
  const todayRound = todayPlan ? dayRoundLabel(todayPlan) : "";
  const workPct = work.total ? Math.round((work.done / work.total) * 100) : 0;

  // ---- Daily subjects dropdowns: four slots for today's subjects.
  // In automatic mode the slots show the planner's subjects for
  // today (the day's focus subject, plus any subject added once it
  // was finished); changing any slot saves the whole displayed set
  // as the user's pick for today. In custom mode the slots show the
  // saved pick.
  // Options are the 16 subjects in rotation order (CPM first) plus
  // the Unclassified PYQs bucket.
  const isCustom = model.todayCustomSubjects != null;
  const pickerOptions = useMemo(
    () => [...ROTATION, "Unclassified"],
    [],
  );
  const autoKeys = todayPlan ? todayPlan.subjects.map((s) => s.key) : [];
  const slotSource = isCustom ? (model.todayCustomSubjects as string[]) : autoKeys;
  const slots: string[] = [0, 1, 2, 3].map((i) => slotSource[i] ?? "");
  const changeSlot = (idx: number, value: string) => {
    const next = [...slots];
    next[idx] = value;
    const subjects = [...new Set(next.filter(Boolean))];
    onSetDailySubjects(subjects);
  };

  return (
    <div className="cov-card dw-plan">
      <div className="dw-head">
        <div>
          <div className="cov-kicker">Daywise planner</div>
          <h3>Day by day to the exam — three rounds</h3>
        </div>
        <span className="dw-days-left">
          {model.totalDays > 0
            ? `Day ${Math.min(model.todayIdx + 1, model.totalDays)} of ${model.totalDays} · ${model.daysLeft} days left`
            : "Exam day"}
        </span>
      </div>

      {/* Three-round progress: how far each full pass over the deck
          has got, and the passes still to go. */}
      <div className="dw-rounds" aria-label="Progress through the three rounds">
        <div className="dw-rounds-nums">
          <b>{workPct}%</b> of the {PLAN_ROUNDS}-round plan done · {work.left.toLocaleString("en-IN")}{" "}
          passes to go
        </div>
        <div className="dw-rounds-rows">
          {work.roundDone.map((n, i) => (
            <div className="dw-round-row" key={i}>
              <span className="dw-round-lab">Round {i + 1}</span>
              <span className="cb">
                <i style={{ width: (work.cards ? Math.round((n / work.cards) * 100) : 0) + "%" }} />
              </span>
              <span className="dw-round-n">
                {n.toLocaleString("en-IN")} / {work.cards.toLocaleString("en-IN")} cards
              </span>
            </div>
          ))}
        </div>
      </div>

      {todayPlan && todayTotal > 0 && (
        <div className="dw-picker">
          <div className="dw-picker-head">
            <span className="dw-picker-lab" id="dw-picker-lab">Daily subjects — today</span>
            <span className={"dw-picker-state" + (isCustom ? " custom" : "")}>
              {isCustom ? "Your pick for today" : "Planner's pick"}
            </span>
          </div>
          <div className="dw-picker-grid" role="group" aria-labelledby="dw-picker-lab">
            {slots.map((val, i) => (
              <div className="dw-picker-field" key={i}>
                <label htmlFor={`dwSubj${i + 1}`}>Subject {i + 1}</label>
                <select
                  id={`dwSubj${i + 1}`}
                  value={val}
                  onChange={(e) => changeSlot(i, e.target.value)}
                >
                  <option value="">— None —</option>
                  {pickerOptions.map((k) => (
                    <option key={k} value={k}>
                      {SUBJ_TOTALS[k]?.name ?? k}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
          <div className="dw-picker-foot">
            <span className="dw-picker-note">
              {isCustom
                ? "Today's set below is drawn from your subjects first — same daily quota, fewest passes first; if a picked subject runs out of cards, the rest of the quota is filled from the planner's rotation so the day still completes. Tomorrow returns to the planner's rotation unless you pick again."
                : "Pick your own subjects for today — change any dropdown and today's set is rebuilt from those subjects first, at the same daily quota."}
            </span>
            {isCustom && (
              <button
                type="button"
                className="dw-picker-reset"
                onClick={() => onSetDailySubjects([])}
              >
                Reset to planner's pick
              </button>
            )}
          </div>
        </div>
      )}

      {todayPlan && todayTotal > 0 ? (
        <div className="cov-focus dw-focus">
          <div className="fl">Today · {fmtDayLong(model.today)}</div>
          <div className="ft">{todayPlan.subjLabel}</div>
          <div className="fs">
            {todayPlan.theory.length} theory card{todayPlan.theory.length === 1 ? "" : "s"} +{" "}
            {todayPlan.questions.length} PYQ questions to do
            {todayRound ? ` · ${todayRound}` : ""}
            {todayYearLab ? ` · ${todayYearLab}` : ""}
            {model.todayServed.theory + model.todayServed.questions > 0
              ? ` · ${model.todayServed.theory + model.todayServed.questions} done today — each finished card replaced by the next in line`
              : ""}
          </div>
          <div className="dw-mix" aria-label="Today's set by subject">
            {todayPlan.subjects.map((s) => (
              <span className="dw-mix-chip" key={s.key}>
                {s.name} · {s.theory + s.questions}
              </span>
            ))}
          </div>
          {todayPlan.theory.length > 0 && (
            <>
              <div className="dw-thlab">Theory today</div>
              <ul className="dw-thlist">
                {todayPlan.theory.map((c) => (
                  <li key={c.id}>{c.title ?? c.subjName}</li>
                ))}
              </ul>
            </>
          )}
          <button
            type="button"
            onClick={() =>
              onStartDay(
                [...todayPlan.theory.map((c) => c.id), ...todayPlan.questions.map((c) => c.id)],
                `Today's set · ${todayPlan.subjLabel}`,
              )
            }
          >
            Start today's set →
          </button>
        </div>
      ) : (
        <div className="cov-focus dw-focus">
          <div className="fl">Today · {fmtDayLong(model.today)}</div>
          <div className="ft">{examPassed ? "Exam day" : "All three rounds complete"}</div>
          <div className="fs">
            {examPassed
              ? "Sunday 31 January 2027 — UPSC ESE 2027 Prelims, Paper-II Civil. All the best."
              : "Every theory card has been read and every PYQ question attempted three times — the full three-round plan is done. Anything from here is extra revision."}
          </div>
        </div>
      )}

      {(nextDays.length > 0 || past.length > 0) && (
        <>
          <div className="dw-list">
            {(expanded ? allDays : nextDays.map((day) => ({ day, when: "future" as const }))).map(
              ({ day, when }) => {
                const st = dayProgress(day, readSet, markedSet);
                const round = when === "past" ? "" : dayRoundLabel(day);
                const chip =
                  when === "today" ? (
                    <span className="dw-state today">Today</span>
                  ) : when === "past" ? (
                    st.complete ? (
                      <span className="dw-state done">✓ Done</span>
                    ) : (
                      <span className="dw-state missed">Missed</span>
                    )
                  ) : (
                    <span className="dw-state">Upcoming</span>
                  );
                return (
                  <div className="dw-row" key={day.date.getTime()}>
                    <span className="dw-date">
                      {day.date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                      <span>
                        {day.date.toLocaleDateString("en-GB", { weekday: "long" })}
                      </span>
                    </span>
                    <span className="dw-main">
                      <span className="nm">{day.subjLabel}</span>
                      <span className="ct">
                        {day.theory.length} theory · {day.questions.length} questions
                        {round ? ` · ${round}` : ""}
                        {when === "past" && !st.complete && st.doneCount > 0
                          ? ` · ${st.doneCount} of ${st.total} done`
                          : ""}
                      </span>
                    </span>
                    {chip}
                  </div>
                );
              },
            )}
          </div>
          {allDays.length > nextDays.length && (
            <button
              className="dw-more"
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded
                ? "Show fewer days"
                : `Show the full plan — all ${allDays.length} days`}
            </button>
          )}
        </>
      )}

      <div className="plan-note">
        The plan covers the whole deck {PLAN_ROUNDS} times before the exam: every theory card read{" "}
        {PLAN_ROUNDS}× and every PYQ question attempted on {PLAN_ROUNDS} different days. Each day's
        set is worked out live — passes still left ÷ days left — and focuses on one subject a day:
        the day's subject in the rotation (CPM first), moving one subject forward each day, so
        every subject gets its own focused day, revisited as the rounds deepen. The next subject
        is added only once the day's subject is finished — when its remaining cards can't fill
        the day's quota, the rest of the quota is drawn from the next subject in the rotation.
        Use the Daily subjects dropdowns above to override today's focus with your own pick for
        the day. Within a subject, fewest passes first. Today's set
        updates itself as you work: finish a chapter and it is replaced by the next one in line, so
        the list above always shows what is still to do — a card is never asked for twice in one
        day, and its remaining passes return from tomorrow. Anything missed
        rolls into the days ahead; past days show the set as first laid out from{" "}
        {model.start.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}.
        {roundsDone ? " All three rounds are complete." : ""}
      </div>
    </div>
  );
}
