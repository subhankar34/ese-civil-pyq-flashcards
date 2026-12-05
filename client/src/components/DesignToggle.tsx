// Design toggle: Classic / Dashboard segmented pill, styled like the
// theme toggle. The choice is saved on the server via the progress API
// and App stamps it on <html data-design>; legacy.css keys the whole
// dashboard skin off that attribute, so every screen switches at once
// and no progress data is involved.

import type { DesignPref } from "../lib/progress";

const OPTIONS: { value: DesignPref; label: string; glyph: string }[] = [
  { value: "classic", label: "Classic", glyph: "▦" },
  { value: "dashboard", label: "Dashboard", glyph: "▤" },
];

export function DesignToggle({
  value,
  onChange,
}: {
  value: DesignPref;
  onChange: (d: DesignPref) => void;
}) {
  return (
    <div className="themetabs" role="group" aria-label="Design">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
        >
          <span aria-hidden="true">{o.glyph}</span> {o.label}
        </button>
      ))}
    </div>
  );
}
