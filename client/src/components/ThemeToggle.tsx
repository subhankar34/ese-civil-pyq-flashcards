// Theme toggle: Light / System / Dark segmented pill (sun / half / moon
// glyphs). The choice is saved on the server via the progress API; the
// effective theme is resolved in App (system follows the device setting).

import type { ThemePref } from "../lib/progress";

const OPTIONS: { value: ThemePref; label: string; glyph: string }[] = [
  { value: "light", label: "Light", glyph: "☀" },
  { value: "system", label: "System", glyph: "◐" },
  { value: "dark", label: "Dark", glyph: "☾" },
];

export function ThemeToggle({
  value,
  onChange,
}: {
  value: ThemePref;
  onChange: (t: ThemePref) => void;
}) {
  return (
    <div className="themetabs" role="group" aria-label="Colour theme">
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
