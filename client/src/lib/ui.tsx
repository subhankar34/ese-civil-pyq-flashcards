// Small shared UI helpers: HTML fragment rendering (for the ported math /
// theory formatters, which produce HTML strings) and Crewfit-style
// count-up numbers.

import { useEffect, useRef, useState } from "react";

export const REDUCED_MOTION =
  typeof window !== "undefined" &&
  !!window.matchMedia &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Renders an HTML string produced by the deck's own formatters. The
 *  content is the user's own notes/deck data, formatted by mathfmt. */
export function Html({
  html,
  className,
  as: Tag = "div",
}: {
  html: string;
  className?: string;
  as?: "div" | "span" | "section" | "article";
}) {
  return <Tag className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Ease-out count-up from the previously shown value to `target`. */
export function CountUp({
  target,
  suffix = "",
  duration = 900,
  format,
}: {
  target: number;
  suffix?: string;
  duration?: number;
  format?: (v: number) => string;
}) {
  const [val, setVal] = useState(REDUCED_MOTION ? target : 0);
  const shown = useRef(REDUCED_MOTION ? target : 0);
  const rafRef = useRef(0);

  useEffect(() => {
    if (REDUCED_MOTION) {
      shown.current = target;
      setVal(target);
      return;
    }
    const from = shown.current;
    if (from === target) {
      setVal(target);
      return;
    }
    let start: number | null = null;
    const step = (ts: number) => {
      if (!start) start = ts;
      const t = Math.min(1, (ts - start) / duration);
      const e = 1 - Math.pow(1 - t, 3);
      const v = Math.round(from + (target - from) * e);
      shown.current = v;
      setVal(v);
      if (t < 1) rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafRef.current);
  }, [target, duration]);

  return <>{(format ? format(val) : String(val)) + suffix}</>;
}

export function fmtTime(s: number): string {
  const m = Math.floor(s / 60);
  const ss = s % 60;
  return (m < 10 ? "0" : "") + m + ":" + (ss < 10 ? "0" : "") + ss;
}
