// Fluid colour picker — replaces the Dashboard's preset-palette
// dropdown. Instead of choosing one of eleven fixed themes, the
// user picks colours freely and the whole Dashboard is derived
// from them (legacy.css, [data-fluid] blocks: OKLCH relative
// colours pin the lightness per light/dark scheme, neutrals are
// tinted toward the hue). Two ways to pick:
//   - ONE colour: the first seed drives everything — the main
//     accent directly, the supporting accents as analogous hues.
//   - A COMBINATION of two colours: the first seed drives the
//     main accent exactly as above; the second seed drives the
//     supporting accents and the far end of the header/feature
//     gradients (the [data-fluid2] blocks).
// The panel follows the researched picker shape:
//   1. curated swatches first (the old palettes' lead colours, as
//      one-tap starting points — not themes),
//   2. a "Custom" full-spectrum picker (the native colour input)
//      with a hex field beside it, always,
//   3. colour combinations: curated pairs plus a build-your-own
//      pair of spectrum pickers with live preview,
//   4. the user's recent custom colours,
//   5. a live WCAG contrast readout for the colours being picked,
//   6. a reset back to the default palette.
// Picking applies instantly (live preview while a picker drags;
// the choice is saved on the server via the progress API on
// commit). Picking a single colour replaces any saved
// combination; the combination controls keep both colours. The
// choice styles the Dashboard design only; Classic keeps its own
// colour schemes (ClassicSchemeToggle).

import { useEffect, useRef, useState } from "react";
import {
  FLUID_COMBOS,
  FLUID_DEFAULT_HEX,
  FLUID_PAIR_DEFAULT_HEX,
  FLUID_SWATCHES,
  contrastRatio,
  derivedAccent2Hex,
  derivedAccentHex,
  normalizeHex,
} from "../lib/fluid";

export function FluidColorToggle({
  value,
  value2,
  recents,
  onCommit,
  onClear,
  onPreview,
}: {
  /** The saved fluid accent ("#RRGGBB"), or "" when no custom
   *  colour is set and the preset palette still drives the look. */
  value: string;
  /** The saved combination's second accent ("#RRGGBB"), or ""
   *  when the fluid theme is a single colour. */
  value2: string;
  /** Recent custom colours, newest first (server-saved). */
  recents: string[];
  /** Save a colour — with a second hex for a combination, or ""
   *  for a single colour (which replaces any saved combination). */
  onCommit: (hex: string, hex2: string) => void;
  /** Clear the fluid colour(s) — back to the preset palette. */
  onClear: () => void;
  /** Live-preview a colour / combination while picking (null =
   *  restore the saved look). */
  onPreview: (pair: { accent: string; accent2: string } | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // The single colour currently being picked in the panel: starts
  // from the saved accent (or the default) each time it opens.
  const [draft, setDraft] = useState<string>(value || FLUID_DEFAULT_HEX);
  const [hexText, setHexText] = useState<string>(value || FLUID_DEFAULT_HEX);
  const [hexError, setHexError] = useState("");
  // The pair builder's two drafts, and the pair the contrast
  // readout currently describes (the last thing previewed).
  const [pairA, setPairA] = useState<string>(value || FLUID_DEFAULT_HEX);
  const [pairB, setPairB] = useState<string>(value2 || FLUID_PAIR_DEFAULT_HEX);
  const [shown, setShown] = useState<{ a: string; b: string }>({ a: value || FLUID_DEFAULT_HEX, b: value2 });

  const openPanel = () => {
    const start = value || FLUID_DEFAULT_HEX;
    setDraft(start);
    setHexText(start);
    setHexError("");
    setPairA(start);
    setPairB(value2 || FLUID_PAIR_DEFAULT_HEX);
    setShown({ a: start, b: value2 });
    setOpen(true);
  };

  const closePanel = () => {
    setOpen(false);
    // Leaving without committing restores the saved colours' look.
    onPreview(null);
  };

  // Close on any pointer press outside the panel and on Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        closePanel();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closePanel();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, value, value2]);

  /** Preview a single colour: the saved second colour (if any)
   *  stays in the preview, so what you see is what saving this
   *  colour alongside the current combination would look like. */
  const previewSingle = (hex: string) => {
    setDraft(hex);
    setHexText(hex);
    setHexError("");
    setShown({ a: hex, b: value2 });
    onPreview({ accent: hex, accent2: value2 });
  };

  /** Preview a combination from the pair builder. */
  const previewPair = (a: string, b: string) => {
    setPairA(a);
    setPairB(b);
    setShown({ a, b });
    onPreview({ accent: a, accent2: b });
  };

  /** Commit a single colour — replaces any saved combination. */
  const commitSingle = (hex: string) => {
    onCommit(hex, "");
    setOpen(false);
  };

  /** Commit a two-colour combination. */
  const commitPair = (a: string, b: string) => {
    onCommit(a, b);
    setOpen(false);
  };

  const applyHexText = () => {
    const norm = normalizeHex(hexText);
    if (!norm) {
      setHexError("Enter a hex colour like #2E7DA6");
      return;
    }
    setHexError("");
    commitSingle(norm);
  };

  // Contrast readout for the pair being shown: the accents the
  // dashboard will actually paint (lightness pinned per scheme)
  // against each scheme's page base — the research's "check at
  // pick time" gate. It never blocks a colour: a low ratio is
  // reported as a fills-and-highlights colour, and text on the
  // accent switches between white and deep ink automatically.
  const accLight = derivedAccentHex(shown.a, false);
  const accDark = derivedAccentHex(shown.a, true);
  const ratioLight = contrastRatio(accLight, "#EEF1F2");
  const ratioDark = contrastRatio(accDark, "#000000");
  const acc2Light = shown.b ? derivedAccent2Hex(shown.b, false) : "";
  const acc2Dark = shown.b ? derivedAccent2Hex(shown.b, true) : "";
  const ratio2Light = shown.b ? contrastRatio(acc2Light, "#EEF1F2") : 0;
  const ratio2Dark = shown.b ? contrastRatio(acc2Dark, "#000000") : 0;
  const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

  const buttonSwatch = value
    ? value2
      ? `linear-gradient(135deg, ${value} 0%, ${value} 50%, ${value2} 50%, ${value2} 100%)`
      : value
    : "conic-gradient(#C2410C,#C98A00,#237A58,#1E6E8C,#4A47B5,#A83A6F,#C2410C)";

  return (
    <div className="paldd" ref={rootRef}>
      <button
        type="button"
        className="paldd-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          value
            ? value2
              ? `Dashboard colour: combination ${value} and ${value2}. Change colours`
              : `Dashboard colour: custom ${value}. Change colour`
            : "Dashboard colour: preset palette. Pick a custom colour or combination"
        }
        title="Dashboard colour — pick any colour, or a combination of two; the dashboard derives its theme from them"
        onClick={() => (open ? closePanel() : openPanel())}
      >
        <span className="pal-sw" aria-hidden="true" style={{ background: buttonSwatch }} />
        <span className="paldd-name">{value ? (value2 ? `${value} + ${value2}` : value) : "Custom colour"}</span>
        <span className="paldd-chev" aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="fluid-menu" role="dialog" aria-label="Pick a dashboard colour or combination">
          <div className="fluid-sec">
            <span className="fluid-lbl">Quick colours</span>
            <div className="fluid-swatches">
              {FLUID_SWATCHES.map((s) => (
                <button
                  key={s.hex}
                  type="button"
                  className={"fluid-sw" + (value === s.hex && !value2 ? " sel" : "")}
                  style={{ background: s.hex }}
                  aria-label={`${s.name} ${s.hex}`}
                  title={`${s.name} · ${s.hex}`}
                  onClick={() => commitSingle(s.hex)}
                />
              ))}
            </div>
          </div>

          <div className="fluid-sec">
            <span className="fluid-lbl">Custom colour</span>
            <div className="fluid-customrow">
              <label className="fluid-pickerwrap">
                <input
                  type="color"
                  className="fluid-colorinput"
                  value={draft.toLowerCase()}
                  aria-label="Full colour spectrum picker"
                  onInput={(e) => previewSingle((e.target as HTMLInputElement).value.toUpperCase())}
                  onChange={(e) => commitSingle(e.target.value.toUpperCase())}
                />
                <span className="fluid-pickerface" style={{ background: draft }} aria-hidden="true" />
              </label>
              <span className="fluid-hexwrap">
                <input
                  type="text"
                  className="fluid-hexinput"
                  value={hexText}
                  aria-label="Hex colour value"
                  placeholder="#2E7DA6"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={(e) => {
                    setHexText(e.target.value);
                    const norm = normalizeHex(e.target.value);
                    if (norm) previewSingle(norm);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") applyHexText();
                  }}
                />
                <button type="button" className="fluid-apply" onClick={applyHexText}>
                  Apply
                </button>
              </span>
            </div>
            {hexError ? (
              <p className="fluid-err" role="alert">{hexError}</p>
            ) : (
              <p className="fluid-note">
                One colour is enough — buttons, highlights, the header gradient and the
                supporting accents are all derived from it, lightened automatically in dark
                mode. Picking a single colour replaces a saved combination; for two colours
                together, use the combinations below.
              </p>
            )}
          </div>

          <div className="fluid-sec">
            <span className="fluid-lbl">Colour combinations</span>
            <div className="fluid-combos">
              {FLUID_COMBOS.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  className={"fluid-combo" + (value === c.a && value2 === c.b ? " sel" : "")}
                  aria-label={`Combination ${c.name}: ${c.a} with ${c.b}`}
                  title={`${c.name} · ${c.a} + ${c.b}`}
                  onClick={() => commitPair(c.a, c.b)}
                >
                  <span
                    className="fluid-combochip"
                    aria-hidden="true"
                    style={{ background: `linear-gradient(135deg, ${c.a} 0%, ${c.a} 50%, ${c.b} 50%, ${c.b} 100%)` }}
                  />
                  <span className="fluid-comboname">{c.name}</span>
                </button>
              ))}
            </div>
            <div className="fluid-pairbuild">
              <span className="fluid-pairpick">
                <span className="fluid-pairlbl" id="fluid-pair-lbl-1">Colour 1</span>
                <label className="fluid-pickerwrap">
                  <input
                    type="color"
                    className="fluid-colorinput"
                    value={pairA.toLowerCase()}
                    aria-labelledby="fluid-pair-lbl-1"
                    onInput={(e) => previewPair((e.target as HTMLInputElement).value.toUpperCase(), pairB)}
                  />
                  <span className="fluid-pickerface" style={{ background: pairA }} aria-hidden="true" />
                </label>
              </span>
              <span className="fluid-pairpick">
                <span className="fluid-pairlbl" id="fluid-pair-lbl-2">Colour 2</span>
                <label className="fluid-pickerwrap">
                  <input
                    type="color"
                    className="fluid-colorinput"
                    value={pairB.toLowerCase()}
                    aria-labelledby="fluid-pair-lbl-2"
                    onInput={(e) => previewPair(pairA, (e.target as HTMLInputElement).value.toUpperCase())}
                  />
                  <span className="fluid-pickerface" style={{ background: pairB }} aria-hidden="true" />
                </label>
              </span>
              <button type="button" className="fluid-apply" onClick={() => commitPair(pairA, pairB)}>
                Apply pair
              </button>
            </div>
            <p className="fluid-note">
              The first colour drives buttons and the main accent; the second drives the
              highlights, the multi-colour accents and the far end of the header gradient.
              The pair previews live as you pick — Apply pair saves it.
            </p>
            {value2 && (
              <button
                type="button"
                className="fluid-remove2"
                onClick={() => commitSingle(value)}
              >
                Remove second colour — keep {value} only
              </button>
            )}
          </div>

          <div className="fluid-sec">
            <span className="fluid-lbl">Contrast of the derived accents</span>
            <p className="fluid-contrast">
              <span>Colour 1 — light pages {fmt(ratioLight)}:1</span>
              <span aria-hidden="true">·</span>
              <span>dark pages {fmt(ratioDark)}:1</span>
              <span className="fluid-verdict">
                {ratioLight >= 4.5 && ratioDark >= 3
                  ? "Reads as text too (AA)"
                  : "Best for fills & highlights — text on it auto-switches for contrast"}
              </span>
            </p>
            {shown.b && (
              <p className="fluid-contrast">
                <span>Colour 2 — light pages {fmt(ratio2Light)}:1</span>
                <span aria-hidden="true">·</span>
                <span>dark pages {fmt(ratio2Dark)}:1</span>
                <span className="fluid-verdict">
                  Drives highlights & gradients, so it never carries small text on its own
                </span>
              </p>
            )}
          </div>

          {recents.length > 0 && (
            <div className="fluid-sec">
              <span className="fluid-lbl">Recent colours</span>
              <div className="fluid-swatches">
                {recents.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    className={"fluid-sw" + (value === hex && !value2 ? " sel" : "")}
                    style={{ background: hex }}
                    aria-label={`Recent colour ${hex}`}
                    title={hex}
                    onClick={() => commitSingle(hex)}
                  />
                ))}
              </div>
            </div>
          )}

          {value && (
            <button
              type="button"
              className="fluid-reset"
              onClick={() => {
                onClear();
                setOpen(false);
              }}
            >
              Clear custom colour{value2 ? "s" : ""} — back to the preset palette
            </button>
          )}
        </div>
      )}
    </div>
  );
}
