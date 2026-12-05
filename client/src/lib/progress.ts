// Shared types for server-backed progress and this-visit session state.

import type { api, ApiResponse } from "../api";
import type { Card } from "./deck";

export type ProgressData = ApiResponse<typeof api, "getProgress">;
export type Mark = "got" | "shaky";

/** Marks made during this visit only (drives the session summary, the
 *  cover's session-accuracy card and its chart). Long-term marks live in
 *  ProgressData on the server. */
export interface SessionState {
  marks: Record<number, Mark>;
  seq: Mark[];
  seen: Record<number, boolean>;
}

export const EMPTY_SESSION: SessionState = { marks: {}, seq: [], seen: {} };

/** Net accuracy under ESE marking (+2 for a correct attempt, −0.66
 *  for a wrong / not-correct one): net marks ÷ maximum marks, as a
 *  percent. Unlike a plain correct rate it CAN go below 0 — an
 *  all-wrong set scores −33%, and it crosses 0% at about 25% correct
 *  (the break-even where the +2s exactly cancel the −0.66s). It is
 *  also exactly the projected-score percent: net accuracy × 3 is
 *  the score out of 300 the same attempts project to. Returns null
 *  when nothing was attempted (no accuracy exists yet). */
export function netAccuracy(correct: number, attempted: number): number | null {
  if (!attempted) return null;
  return Math.round(((correct * 2 - (attempted - correct) * 0.66) / (attempted * 2)) * 100);
}

/** Unrounded net accuracy (same definition as netAccuracy), for
 *  displays that format their own decimals. Null when unattempted. */
export function netAccuracyValue(correct: number, attempted: number): number | null {
  if (!attempted) return null;
  return ((correct * 2 - (attempted - correct) * 0.66) / (attempted * 2)) * 100;
}

/** Net accuracy with the no-attempts case folded to 0 — for chart /
 *  bar series that need a number for every day (0 there is the
 *  established "nothing attempted yet" placeholder, not a score). */
export function netAccuracyOr0(correct: number, attempted: number): number {
  return netAccuracy(correct, attempted) ?? 0;
}

/** The lowest net accuracy can go: every attempt wrong. Chart and
 *  bar scales for accuracy run from this floor to 100. */
export const NET_ACCURACY_FLOOR = -33;

export type ThemePref = "light" | "dark" | "system";

/** Which visual design the deck renders in: the original warm cream
 *  bento, or the dashboard design. Saved server-side like the theme. */
export type DesignPref = "classic" | "dashboard";

/** Dashboard colour palette — the ten palettes from the frosted-glass
 *  build prompt (workspace/user/files/ese-civil-build-prompt.md §6),
 *  which replaced the earlier five-palette research set. Each carries
 *  exact light- and dark-mode values in legacy.css (the --f-* tokens),
 *  keyed off the data-palette attribute App stamps on <html>; the four
 *  multi-colour palettes also set data-multi. Saved server-side like
 *  the theme and design. Spectrum — the multi-colour palette — is the
 *  default; Teal carries no overrides beyond the base token set. */
export type PalettePref =
  | "spectrum" | "teal" | "indigo" | "forest" | "sand" | "rose"
  | "slate" | "aurora" | "sunset" | "lagoon" | "orchid";

/** The multi-colour palettes: they also set --acc2 / --acc3 /
 *  --hx / --hy and the data-multi attribute (build prompt §6).
 *  "spectrum" — added at the user's request not to keep a monotonous
 *  colour — is the fullest of them: violet lead with teal, green,
 *  amber and coral all live at once, and it is the default. */
export const MULTI_PALETTES: PalettePref[] = ["spectrum", "aurora", "sunset", "lagoon", "orchid"];

export function isMultiPalette(p: PalettePref): boolean {
  return MULTI_PALETTES.includes(p);
}

/** Picker entries. `swatch` is the chip's 16px circular swatch exactly
 *  as the build prompt §4 prescribes: single-colour palettes use a
 *  135° gradient whose halves are the light- and dark-mode accents;
 *  multi-colour palettes use a conic gradient of acc / acc2 / acc3
 *  (light values). */
export const PALETTES: { value: PalettePref; label: string; full: string; feel: string; swatch: string; multi: boolean }[] = [
  { value: "spectrum", label: "Spectrum", full: "Spectrum", feel: "The default — a palette of soft colours at once: dusty violet, slate blue, sage, sand and rose", swatch: "conic-gradient(#6B5CA5,#5A7E9E,#5E8F74,#B89A5E,#B87A8E,#6B5CA5)", multi: true },
  { value: "teal", label: "Teal", full: "Teal", feel: "Deep lagoon teal header fading into a pale page", swatch: "linear-gradient(135deg,#1E6E8C 50%,#5BB4D6 50%)", multi: false },
  { value: "indigo", label: "Indigo dusk", full: "Indigo dusk", feel: "Deep indigo, calm and focused after dark", swatch: "linear-gradient(135deg,#4A47B5 50%,#9A9BFF 50%)", multi: false },
  { value: "forest", label: "Forest moss", full: "Forest moss", feel: "Moss green, growth and streaks", swatch: "linear-gradient(135deg,#237A58 50%,#5FD3A0 50%)", multi: false },
  { value: "sand", label: "Sand ember", full: "Sand ember", feel: "Warm ember orange on pale sand", swatch: "linear-gradient(135deg,#B4561E 50%,#FF9F5E 50%)", multi: false },
  { value: "rose", label: "Rose plum", full: "Rose plum", feel: "Plum and rose, warm but quiet", swatch: "linear-gradient(135deg,#A83A6F 50%,#FF8DBC 50%)", multi: false },
  { value: "slate", label: "Slate graphite", full: "Slate graphite", feel: "Graphite slate, the neutral all-rounder", swatch: "linear-gradient(135deg,#3F5666 50%,#9DB8CA 50%)", multi: false },
  { value: "aurora", label: "Aurora", full: "Aurora", feel: "Multi-colour — violet lead with teal and pink support", swatch: "conic-gradient(#5B4FD0,#0E9E94,#D6477F,#5B4FD0)", multi: true },
  { value: "sunset", label: "Sunset", full: "Sunset", feel: "Multi-colour — burnt orange lead with pink and gold support", swatch: "conic-gradient(#C2410C,#D6336C,#C98A00,#C2410C)", multi: true },
  { value: "lagoon", label: "Lagoon", full: "Lagoon", feel: "Multi-colour — lagoon blue lead with teal and lime support", swatch: "conic-gradient(#1565A8,#0E9E94,#5E8F0C,#1565A8)", multi: true },
  { value: "orchid", label: "Orchid", full: "Orchid", feel: "Multi-colour — orchid purple lead with teal and coral support", swatch: "conic-gradient(#7A2FB8,#0E9E8A,#E0486B,#7A2FB8)", multi: true },
];

/** Classic colour scheme — the Classic design's OWN colour options,
 *  separate from the Dashboard palettes above (the user asked for
 *  schemes for Classic separately from the Dashboard). "spectrum" —
 *  a palette of many soft colours at once — is the default (the
 *  user asked not to keep a monotonous colour, then asked for the
 *  colours more subtle); "cream" is the
 *  original warm-cream design; each other scheme
 *  remaps Classic's base tokens (paper, ink, card, the per-type
 *  tints, hero gradient) in legacy.css, keyed off the data-cscheme
 *  attribute App stamps on <html>, scoped to the Classic design so
 *  the Dashboard design never changes. Saved server-side like the
 *  theme, design and palette. */
export type ClassicSchemePref = "spectrum" | "cream" | "mint" | "sky" | "rose" | "sand" | "slate";

/** Picker entries for the Classic schemes. `swatch` is the same 16px
 *  circular 135° split the palette picker uses — here the scheme's
 *  light paper colour against its hero/cta accent. */
export const CLASSIC_SCHEMES: { value: ClassicSchemePref; label: string; full: string; feel: string; swatch: string }[] = [
  { value: "spectrum", label: "Spectrum", full: "Spectrum — a palette of colours", feel: "The default — every section its own soft colour: dusty violet theory, sage questions, muted sky info, pale amber highlights, terracotta accents", swatch: "conic-gradient(#8B7BC7,#6E8FA8,#7FA88F,#C2A878,#C47A8A,#8B7BC7)" },
  { value: "cream", label: "Cream", full: "Cream — the original", feel: "The original warm cream design, exactly as it was", swatch: "linear-gradient(135deg,#FAF6EF 50%,#E28856 50%)" },
  { value: "mint", label: "Mint Meadow", full: "Mint Meadow", feel: "Pale green paper with deep-green accents", swatch: "linear-gradient(135deg,#EEF6EF 50%,#2F6B4F 50%)" },
  { value: "sky", label: "Sky Paper", full: "Sky Paper", feel: "Pale blue paper with navy accents", swatch: "linear-gradient(135deg,#EFF4FA 50%,#3D5FA8 50%)" },
  { value: "rose", label: "Rose Blush", full: "Rose Blush", feel: "Pale rose paper with plum accents", swatch: "linear-gradient(135deg,#FAF1F3 50%,#8A4A9E 50%)" },
  { value: "sand", label: "Desert Sand", full: "Desert Sand", feel: "Deep warm sand with amber-brown accents", swatch: "linear-gradient(135deg,#F7F0E1 50%,#C96A24 50%)" },
  { value: "slate", label: "Slate Stone", full: "Slate Stone", feel: "Cool grey paper with slate accents — the neutral one", swatch: "linear-gradient(135deg,#F1F3F5 50%,#4A5878 50%)" },
];

/** Dashboard Daily plan card range: how many plan days the dot
 *  matrix shows. Saved server-side with progress like the palette. */
export type PlanRange = "daywise" | "weekwise" | "fortnight" | "monthwise";

export const PLAN_RANGES: { value: PlanRange; label: string; days: number; blurb: string }[] = [
  { value: "daywise", label: "Daywise", days: 1, blurb: "Today's set in detail" },
  { value: "weekwise", label: "Weekwise", days: 7, blurb: "The next 7 days" },
  { value: "fortnight", label: "Fortnight", days: 14, blurb: "The next 14 days" },
  { value: "monthwise", label: "Monthwise", days: 30, blurb: "The next 30 days" },
];

/** Dashboard Daily progress card metric: what the six bars measure.
 *  Saved server-side with progress like the palette. `unit` is the
 *  noun the Today tooltip and popover use ("Today: 5 cards"); for
 *  accuracy the value itself is a percent and the tooltip renders
 *  "Today: 42%". */
export type ProgMetric = "cards" | "questions" | "qattempted" | "theory" | "accuracy" | "attempts";

export const PROG_METRICS: { value: ProgMetric; label: string; unit: string; sub: string }[] = [
  { value: "cards", label: "Cards", unit: "cards", sub: "Cards completed per day · next days planned" },
  { value: "questions", label: "Questions", unit: "questions", sub: "Questions completed per day · next days planned" },
  { value: "qattempted", label: "Questions attempted", unit: "attempted", sub: "PYQ questions attempted per day" },
  { value: "theory", label: "Theory cards", unit: "theory cards", sub: "Theory cards read per day · next days planned" },
  { value: "accuracy", label: "Accuracy", unit: "%", sub: "Net accuracy per day · ESE marking (+2 / −0.66) — can go below 0%" },
  { value: "attempts", label: "Attempts", unit: "attempts", sub: "All attempts per day · PYQ + Random, re-attempts counted" },
];

export interface ProgressApi {
  prog: ProgressData;
  /** Save the colour theme choice (light / dark / system) on the server. */
  setTheme: (theme: ThemePref) => void;
  /** Save the design choice (classic / dashboard) on the server. */
  setDesign: (design: DesignPref) => void;
  /** Save the dashboard colour palette choice on the server. */
  setPalette: (palette: PalettePref) => void;
  /** Save a fluid colour: one freely picked accent hex ("#RRGGBB")
   *  from which the whole Dashboard theme is derived, replacing the
   *  preset palette while set; "" clears it back to the palette.
   *  An optional second hex forms a colour combination — the
   *  second seed drives the supporting accents and gradient ends;
   *  omitting it (or "") keeps the theme single-colour.
   *  Display only — no progress data changes. */
  setFluidColor: (accent: string, accent2?: string) => void;
  /** Live-preview a fluid colour (or combination) while the picker
   *  is open (stamps the seed(s) on <html> only — nothing is
   *  saved). Null restores the saved colour's look. */
  previewFluidColor: (pair: { accent: string; accent2: string } | null) => void;
  /** Save the Classic colour scheme choice on the server (Classic's
   *  own schemes, separate from the Dashboard palette). */
  setCscheme: (cscheme: ClassicSchemePref) => void;
  /** Save the Dashboard Daily plan range choice on the server. */
  setPlanRange: (range: PlanRange) => void;
  /** Save the Dashboard Daily progress metric choice on the server. */
  setProgMetric: (metric: ProgMetric) => void;
  /** Save the AI assistant's internet permission on the server: on =
   *  doubt answers may also draw on live web search results (cited)
   *  when the notes don't cover a topic; off = notes only. */
  setWebAccess: (on: boolean) => void;
  /** Save the user's pick of subjects for one day's planner set
   *  (the Daily subjects dropdowns in the daywise planner): that
   *  day's set is drawn from those subjects first. An empty list
   *  clears the pick back to the planner's automatic focus. */
  setDailySubjects: (day: string, subjects: string[]) => void;
  /** Mark a card: updates this-visit session state, the server record and
   *  today's counters in one go. */
  markCard: (card: Card, mark: Mark) => void;
  /** Save the user's own subject tag for a card (a subject key), or
   *  clear it with null to restore the deck's original subject. */
  setCardTag: (cardId: number, subj: string | null) => void;
  /** Record that a theory card's theory stage was opened. */
  noteTheoryRead: (cardId: number) => void;
  /** Record one answered generated question (session + server totals). */
  recordRandom: (correct: boolean) => void;
  /** Append a doubt-assistant exchange to the saved conversation. */
  addDoubtTurn: (userText: string, answerHtml: string) => void;
  /** Clear the saved doubt-assistant conversation. */
  clearDoubts: () => void;
  /** Focus guard: register one leave (the page was hidden / closed
   *  outside a break) for the given local day; the day and week
   *  counters update optimistically and are then corrected from the
   *  server's returned counts. */
  recordLeave: (day: string) => void;
  /** Focus guard: start a break of the given minutes — while it runs,
   *  leaves are not counted. */
  startBreak: (minutes: number) => void;
  /** Focus guard: end the running break immediately. */
  endBreak: () => void;
}
