// Dashboard-design chrome: the pill navigation bar both reference
// dashboards carry — top pills in the dark finance template, the pill
// nav under the brand in the light "Lumio" template. Rendered ONLY in
// the Dashboard design; Classic has no such bar at all. That is part of
// what makes the two designs structurally different rather than a
// palette swap on the same layout (the first dashboard pass only
// remapped colour tokens, and the user reported "its the same design
// nothing changed"). Every pill is a real navigation control wired to
// the same handlers the cover cards use; the current section is marked
// aria-current, not a dead button.
//
// The active pill is highlighted by ONE sliding indicator (.dash-ind):
// an absolutely positioned pill behind the items whose left / top /
// width / height are measured from the active item and transitioned,
// so the highlight glides between items instead of each item switching
// its own background on. The last measured rect is kept module-level:
// each screen mounts its own nav, so when the user taps "Theory" on
// the cover, the Study screen's nav starts its indicator where the
// highlight last sat and slides it to "Study" — the glide stays
// visible across the screen change. Under prefers-reduced-motion the
// global CSS kills transitions, so the indicator simply lands in place.

import { useEffect, useLayoutEffect, useRef, useState } from "react";

export interface DashNavItem {
  key: string;
  label: string;
  active?: boolean;
  onClick?: () => void;
}

interface IndRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where the highlight sat in the most recently measured nav — the
 *  next nav to mount starts its indicator there and slides home. */
let lastIndRect: IndRect | null = null;

export function DashboardNav({
  items,
  label,
  top,
}: {
  items: DashNavItem[];
  label: string;
  /** Extra top margin when the bar opens a screen (Study / Random /
   *  Made Easy) rather than sitting under the cover's theme row. */
  top?: boolean;
}) {
  const wrapRef = useRef<HTMLSpanElement>(null);
  const itemRefs = useRef(new Map<string, HTMLElement>());
  const [ind, setInd] = useState<(IndRect & { animate: boolean }) | null>(null);
  const indRef = useRef<(IndRect & { animate: boolean }) | null>(null);
  const [, setTick] = useState(0);

  const activeItem = items.find((it) => it.active || !it.onClick);
  const activeKey = activeItem?.key;

  const applyInd = (next: (IndRect & { animate: boolean }) | null) => {
    indRef.current = next;
    setInd(next);
  };

  useLayoutEffect(() => {
    const el = activeKey ? itemRefs.current.get(activeKey) : undefined;
    if (!el) return;
    const rect: IndRect = {
      left: el.offsetLeft,
      top: el.offsetTop,
      width: el.offsetWidth,
      height: el.offsetHeight,
    };
    // A nav inside a hidden view measures 0 — wait until it is shown
    // (the view change re-renders and this effect runs again).
    if (rect.width === 0) return;
    const cur = indRef.current;
    if (!cur) {
      if (lastIndRect) {
        // Start where the highlight last sat, then slide to the
        // active item once that position has painted.
        const from = lastIndRect;
        applyInd({ ...from, animate: false });
        lastIndRect = rect;
        let raf2 = 0;
        const raf1 = requestAnimationFrame(() => {
          raf2 = requestAnimationFrame(() => applyInd({ ...rect, animate: true }));
        });
        return () => {
          cancelAnimationFrame(raf1);
          cancelAnimationFrame(raf2);
        };
      }
      applyInd({ ...rect, animate: false });
      lastIndRect = rect;
      return;
    }
    if (
      cur.left !== rect.left ||
      cur.top !== rect.top ||
      cur.width !== rect.width ||
      cur.height !== rect.height
    ) {
      applyInd({ ...rect, animate: true });
      lastIndRect = rect;
    }
  });

  // Re-measure on viewport changes (pills can reflow / wrap).
  useEffect(() => {
    const onResize = () => setTick((t) => t + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const setItemRef = (key: string) => (el: HTMLElement | null) => {
    if (el) itemRefs.current.set(key, el);
    else itemRefs.current.delete(key);
  };

  return (
    <nav className={"dash-nav" + (top ? " top" : "")} aria-label={label}>
      <span className="dash-brand">
        <svg width="28" height="18" viewBox="0 0 28 18" aria-hidden="true">
          <path d="M2 16L8 2M10 16L16 2M18 16L24 2" stroke="currentColor" strokeWidth="3" strokeLinecap="round" fill="none" />
        </svg>
        ESE Civil
      </span>
      <span className="dash-pills" ref={wrapRef}>
        {ind && (
          <span
            className="dash-ind"
            aria-hidden="true"
            style={{
              left: ind.left,
              top: ind.top,
              width: ind.width,
              height: ind.height,
              transition: ind.animate ? undefined : "none",
            }}
          />
        )}
        {items.map((it) =>
          it.active || !it.onClick ? (
            <span key={it.key} ref={setItemRef(it.key)} className="dash-pill on" aria-current="page">
              {it.label}
            </span>
          ) : (
            <button key={it.key} ref={setItemRef(it.key)} type="button" className="dash-pill" onClick={it.onClick}>
              {it.label}
            </button>
          ),
        )}
      </span>
    </nav>
  );
}
