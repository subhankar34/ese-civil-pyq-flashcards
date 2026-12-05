// Focus guard pill (top of the cover): the site-leaving counter and
// the break timer controls in one pill-shaped bar, so the tracker is
// the first thing seen when the cover opens. The counters come from
// server-saved progress — one stored row per registered leave (the
// App-level guard calls recordLeave whenever the page is hidden or
// closed outside a break), so today / this-week totals compound
// across visits. The break controls start or end the break whose end
// time the server stores; while it runs, the guard counts nothing.
//
// (Vercel build: the focus guard's 5-minute return countdown and
// its alert sound were removed at the user's word. Leaving the page
// only increments the counter — no timer, no sound, no banner.)

import { useEffect, useState } from "react";
import type { ProgressApi } from "../lib/progress";

const BREAK_CHOICES = [5, 10, 15, 20, 30];
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DOW1 = ["M", "T", "W", "T", "F", "S", "S"];

function fmtClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function FocusGuard({ api }: { api: ProgressApi }) {
  const p = api.prog;
  const breakUntil = p.breakUntil;
  const [, setTick] = useState(0);
  // Tick once a second only while a break is running, so its countdown
  // reads live; the interval stops itself at expiry.
  useEffect(() => {
    if (!breakUntil) return;
    const iv = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(iv);
  }, [breakUntil]);
  const breakLeftMs = breakUntil ? breakUntil - Date.now() : 0;
  const onBreak = breakLeftMs > 0;

  return (
    <div
      className="cov-card cov-guard"
      aria-label={
        `Leaving tracker: ${p.leavesToday} leaves today, ${p.leavesWeek} this week. ` +
        (onBreak
          ? `On a break, ${fmtClock(breakLeftMs)} left — leaves aren't counted.`
          : "Leaving the page counts a leave.")
      }
    >
      <span className="fg-label">
        <span className="fg-dot" aria-hidden="true" />
        Leaving tracker
      </span>

      <span className="fg-stat">
        <b>{p.leavesToday}</b>
        <span>left today</span>
      </span>
      <span className="fg-sep" aria-hidden="true" />
      <span className="fg-stat">
        <b>{p.leavesWeek}</b>
        <span>this week</span>
      </span>

      <span
        className="fg-days"
        role="img"
        aria-label={
          "Leaves by day this week: " +
          p.leavesWeekDays.map((d, i) => `${DOW[i]} ${d.count}`).join(", ")
        }
      >
        {p.leavesWeekDays.map((d, i) => (
          <span
            className={"fg-day" + (d.day === p.today.day ? " today" : "")}
            key={d.day}
            title={`${DOW[i]} · ${d.count} leave${d.count === 1 ? "" : "s"}`}
          >
            <span className="fg-day-d">{DOW1[i]}</span>
            <span className="fg-day-n">{d.count}</span>
          </span>
        ))}
      </span>

      <span className="fg-sep" aria-hidden="true" />

      <span className="fg-break">
        {onBreak ? (
          <>
            <span className="fg-break-on" role="timer" aria-label="Break time remaining">
              On break · {fmtClock(breakLeftMs)} left
            </span>
            <button type="button" className="fg-endbreak" onClick={api.endBreak}>
              End break
            </button>
          </>
        ) : (
          <>
            <span className="fg-break-k">Break</span>
            <span className="fg-break-btns" role="group" aria-label="Start a break">
              {BREAK_CHOICES.map((m) => (
                <button key={m} type="button" onClick={() => api.startBreak(m)}>
                  {m} min
                </button>
              ))}
            </span>
          </>
        )}
      </span>
    </div>
  );
}
