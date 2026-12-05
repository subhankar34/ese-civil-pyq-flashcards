// Classic colour-scheme picker: a dropdown menu listing the Classic
// design's own colour schemes (Cream — the original, Mint Meadow,
// Sky Paper, Rose Blush, Desert Sand, Slate Stone), each with a 16px
// circular swatch split between the scheme's paper colour and its
// accent. It mirrors the Dashboard PaletteToggle's mechanics and
// reuses its .paldd styles, but it is a SEPARATE control for a
// separate system: the Dashboard palettes recolour only the
// Dashboard design, these schemes recolour only Classic. The choice
// is saved on the server via the progress API; App stamps it on
// <html data-cscheme> and legacy.css keys the Classic token remaps
// off that attribute. Shown wherever the palette picker appears,
// in place of it while the Classic design is active.

import { useEffect, useRef, useState } from "react";
import { CLASSIC_SCHEMES, type ClassicSchemePref } from "../lib/progress";

export function ClassicSchemeToggle({
  value,
  onChange,
}: {
  value: ClassicSchemePref;
  onChange: (s: ClassicSchemePref) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = CLASSIC_SCHEMES.find((o) => o.value === value) ?? CLASSIC_SCHEMES[0];

  // Close on any pointer press outside the dropdown and on Escape.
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
    <div className="paldd" ref={rootRef}>
      <button
        type="button"
        className="paldd-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Classic colour scheme: ${current?.full ?? ""}. Change scheme`}
        title="Classic colour scheme — colours for the Classic design"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="pal-sw" aria-hidden="true" style={{ background: current?.swatch }} />
        <span className="paldd-name">{current?.label}</span>
        <span className="paldd-chev" aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="paldd-menu" role="listbox" aria-label="Classic colour scheme">
          {CLASSIC_SCHEMES.map((o) => (
            <button
              key={o.value}
              type="button"
              role="option"
              aria-selected={value === o.value}
              className={"paldd-opt" + (value === o.value ? " sel" : "")}
              title={`${o.full} — ${o.feel}`}
              onClick={() => {
                onChange(o.value);
                setOpen(false);
              }}
            >
              <span className="pal-sw" aria-hidden="true" style={{ background: o.swatch }} />
              <span className="paldd-name">{o.label}</span>
              {value === o.value && (
                <span className="paldd-tick" aria-hidden="true">✓</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
