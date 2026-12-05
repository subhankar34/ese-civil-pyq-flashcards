// Fluid colour: one user-picked accent seed drives the whole
// Dashboard design — or TWO seeds, when the user picks a colour
// combination: the first seed drives the main accent as below,
// the second drives the supporting accents and gradient ends.
// The user picks ANY colour (curated swatch, the full spectrum
// picker, or a pasted hex); the dashboard's --f-* tokens are then
// derived from the seed(s) in legacy.css with OKLCH relative
// colour syntax — the hue (and roughly the chroma) follow the
// user, while the lightness is pinned per scheme (L 0.52 in light
// mode, L 0.75 in dark mode) so the result stays readable in
// both. This follows the researched pattern (Linear / Material
// You: 1–3 seeds in, the whole semantic palette derived; see
// DATA-PLAN "Fluid colour options"). This module holds only the
// colour maths the picker and App need in JS: hex parsing, OKLCH
// conversion (to mirror the CSS derivation for the contrast
// readout), WCAG contrast ratios, and the black/white foreground
// choice for text sitting on the accent.

/** Curated starting swatches — the researched picker's first level
 *  (6–8 swatches before the full spectrum opens). These are the
 *  lead accents of the retired preset palettes, kept as one-tap
 *  starting points inside the fluid system rather than as themes. */
export const FLUID_SWATCHES: { hex: string; name: string }[] = [
  { hex: "#1E6E8C", name: "Lagoon teal" },
  { hex: "#6B5CA5", name: "Dusty violet" },
  { hex: "#4A47B5", name: "Indigo" },
  { hex: "#237A58", name: "Forest green" },
  { hex: "#B4561E", name: "Ember orange" },
  { hex: "#A83A6F", name: "Rose plum" },
  { hex: "#C98A00", name: "Ochre gold" },
  { hex: "#3F5666", name: "Slate graphite" },
];

/** The accent the picker opens on when no custom colour is set —
 *  the Spectrum palette's lead, the deck's default colour. */
export const FLUID_DEFAULT_HEX = "#6B5CA5";

/** Curated colour COMBINATIONS — two seeds that work as a pair.
 *  The first colour drives the main accent exactly like a single
 *  fluid colour; the second drives the supporting accents and the
 *  far end of the header/feature gradients (the roles the retired
 *  multi-colour palettes' second and third hues played). The pairs
 *  are drawn from those palettes' own hue combinations (Aurora,
 *  Sunset, Lagoon, Orchid, Spectrum) plus one fresh pairing. */
export const FLUID_COMBOS: { a: string; b: string; name: string }[] = [
  { a: "#4A47B5", b: "#0E9E94", name: "Indigo × Teal" },
  { a: "#C2410C", b: "#C98A00", name: "Ember × Gold" },
  { a: "#1565A8", b: "#5E8F0C", name: "Ocean × Lime" },
  { a: "#7A2FB8", b: "#0E9E8A", name: "Violet × Jade" },
  { a: "#6B5CA5", b: "#C47A8A", name: "Violet × Rose" },
  { a: "#237A58", b: "#C98A00", name: "Forest × Ochre" },
];

/** The second colour the pair builder opens on when the user has
 *  no combination saved yet — a teal that pairs with the default
 *  first colour the way the Aurora palette paired them. */
export const FLUID_PAIR_DEFAULT_HEX = "#0E9E94";

const HEX_RE = /^#?[0-9a-fA-F]{6}$/;
const HEX3_RE = /^#?[0-9a-fA-F]{3}$/;

/** Normalise a user-typed hex ("2e7da6", "#2E7DA6", "#abc") to the
 *  canonical "#RRGGBB" uppercase form, or null when it isn't one. */
export function normalizeHex(raw: string): string | null {
  const s = raw.trim();
  if (HEX3_RE.test(s)) {
    const t = s.replace("#", "");
    return ("#" + t.split("").map((ch) => ch + ch).join("")).toUpperCase();
  }
  if (!HEX_RE.test(s)) return null;
  return ("#" + s.replace("#", "")).toUpperCase();
}

export function isHexColor(s: string): boolean {
  return /^#[0-9A-F]{6}$/.test(s);
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const n = parseInt(hex.replace("#", ""), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function srgbToLinear(c01: number): number {
  return c01 <= 0.04045 ? c01 / 12.92 : Math.pow((c01 + 0.055) / 1.055, 2.4);
}
function linearToSrgb(c: number): number {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.min(1, Math.max(0, v));
}

/** WCAG relative luminance of a hex colour (0 = black, 1 = white). */
export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  return (
    0.2126 * srgbToLinear(r / 255) +
    0.7152 * srgbToLinear(g / 255) +
    0.0722 * srgbToLinear(b / 255)
  );
}

/** WCAG contrast ratio between two hex colours (1–21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

export interface Oklch {
  l: number;
  c: number;
  h: number; // degrees
}

/** sRGB hex → OKLCH (Björn Ottosson's OKLab matrices). */
export function hexToOklch(hex: string): Oklch {
  const { r, g, b } = hexToRgb(hex);
  const lr = srgbToLinear(r / 255);
  const lg = srgbToLinear(g / 255);
  const lb = srgbToLinear(b / 255);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.sqrt(A * A + B * B);
  let H = (Math.atan2(B, A) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { l: L, c: C, h: H };
}

/** OKLCH → sRGB hex, channels clamped into gamut (an estimate good
 *  enough for the picker's contrast readout). */
export function oklchToHex(L: number, C: number, Hdeg: number): string {
  const H = (Hdeg * Math.PI) / 180;
  const a = C * Math.cos(H);
  const b = C * Math.sin(H);
  const l = L + 0.3963377774 * a + 0.2158037573 * b;
  const m = L - 0.1055613458 * a - 0.0638541728 * b;
  const s = L - 0.0894841775 * a - 1.291485548 * b;
  const l3 = l * l * l;
  const m3 = m * m * m;
  const s3 = s * s * s;
  const lr = 4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3;
  const lg = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3;
  const lb = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3;
  const to255 = (v: number) => Math.round(linearToSrgb(v) * 255);
  const part = (v: number) => v.toString(16).padStart(2, "0");
  return ("#" + part(to255(lr)) + part(to255(lg)) + part(to255(lb))).toUpperCase();
}

/** The accent the dashboard actually paints for a seed, mirroring
 *  the legacy.css fluid derivation: hue follows the seed, chroma is
 *  kept (capped), lightness is pinned per scheme — 0.52 in light
 *  mode (deep enough to read as a fill/accent on pale surfaces),
 *  0.75 with slightly reduced chroma in dark mode. */
export function derivedAccentHex(seedHex: string, dark: boolean): string {
  const { c, h } = hexToOklch(seedHex);
  if (dark) return oklchToHex(0.75, Math.min(c * 0.8, 0.17), h);
  return oklchToHex(0.52, Math.min(c, 0.19), h);
}

/** The supporting accent the dashboard paints for a combination's
 *  SECOND seed, mirroring the legacy.css [data-fluid2] derivation:
 *  hue follows the second seed, lightness pinned like the primary's
 *  supporting accents (0.55 light, 0.72 with reduced chroma dark).
 *  Used for the picker's contrast readout of the second colour. */
export function derivedAccent2Hex(seedHex: string, dark: boolean): string {
  const { c, h } = hexToOklch(seedHex);
  if (dark) return oklchToHex(0.72, Math.min(c * 0.8, 0.17), h);
  return oklchToHex(0.55, Math.min(c, 0.17), h);
}

/** Foreground for text sitting ON the derived accent: whichever of
 *  white / deep ink contrasts more against it (the JS form of the
 *  research's auto-picked --accent-foreground). Returned as a CSS
 *  colour App stamps as --fluid-onacc. */
export function onAccentColor(seedHex: string, dark: boolean): string {
  const acc = derivedAccentHex(seedHex, dark);
  const ink = "#14262E";
  return contrastRatio(acc, "#FFFFFF") >= contrastRatio(acc, ink) ? "#FFFFFF" : ink;
}
