// Deterministic change-intent parser for `agentChat` (api/actions.ts).
//
// The AI assistant's third job — making changes to the site on the
// visitor's behalf — works WITHOUT an LLM key through this module:
// it recognises the change requests users actually phrase ("change
// theme to dark", "mark this card got it", "set today's subjects to
// CPM and Fluid Mechanics") and executes them through the site's
// existing action handlers, on the same visitor context, so every
// change applies to that visitor only.
//
// Rules:
// - Only UI-equivalent changes are handled here: the same things the
//   user can already do in the UI (theme/design/palette/colour
//   scheme/fluid colours, planner range/metric, daily subjects, web
//   access, breaks, marking a card, re-tagging a card, marking a
//   theory card read). The parser is conservative: a message must
//   carry an explicit change verb plus a recognised target, or it is
//   not a change request and falls through to doubt answering.
// - Destructive actions are NEVER executed silently. Deleting an
//   uploaded file and clearing the conversation need explicit
//   confirmation in the same conversation: the parser first replies
//   with a confirmation prompt, and only a later affirmative message
//   — checked against the conversation history for that exact prompt
//   — executes it. Resetting stats/progress and deleting cards are
//   refused outright (no action exists for them from the chat).
// - The parser never invents values: subjects, palettes, schemes and
//   colours must resolve to a known value, or the reply says which
//   part was not recognised instead of guessing.

export interface ChangeCardContext {
  id: number;
  kind: string;
  subjName: string;
  title: string;
}

export interface ChangeHistoryEntry {
  role: "u" | "a";
  text: string;
}

export interface ChangeContext {
  /** Today's date (YYYY-MM-DD) — the client sends it with the request. */
  today: string;
  /** The card the user is looking at, if the assistant was opened
   *  from a card ("Ask about this"). Needed for "this card" intents. */
  currentCard?: ChangeCardContext | null;
  /** Recent conversation, newest last (as the client sends it). */
  history: ChangeHistoryEntry[];
  /** Execute one of the site's actions on this visitor's state. */
  exec: (action: string, args: Record<string, unknown>) => Promise<unknown>;
}

export type ChangeOutcome =
  | { handled: true; reply: string; changed: true }
  | { handled: true; reply: string; changed: false }
  | { handled: false };

/* ---------------- reference data ---------------- */

const SUBJECTS: { key: string; name: string; aliases: string[] }[] = [
  { key: "BMC", name: "Building Materials & Construction", aliases: ["bmc", "buildingmaterials", "buildingmaterialsconstruction", "materials"] },
  { key: "SOM", name: "Strength of Materials", aliases: ["som", "strengthofmaterials", "strength", "mos"] },
  { key: "Structural", name: "Structural Analysis", aliases: ["structural", "structuralanalysis", "sa"] },
  { key: "Steel", name: "Steel Structures", aliases: ["steel", "steelstructures"] },
  { key: "RCC", name: "RCC & Prestressed Concrete", aliases: ["rcc", "rccprestressedconcrete", "prestressed", "concrete"] },
  { key: "CPM", name: "Construction Planning & Management", aliases: ["cpm", "constructionplanningmanagement", "constructionplanning", "planningmanagement", "pert"] },
  { key: "Fluid", name: "Fluid Mechanics", aliases: ["fluid", "fluidmechanics", "fm"] },
  { key: "OCF", name: "Open Channel Flow", aliases: ["ocf", "openchannelflow", "openchannel"] },
  { key: "Hydrology", name: "Hydrology", aliases: ["hydrology", "hydro"] },
  { key: "Irrigation", name: "Irrigation Engineering", aliases: ["irrigation", "irrigationengineering"] },
  { key: "Environment", name: "Environmental Engineering", aliases: ["environment", "environmental", "environmentalengineering"] },
  { key: "Soil", name: "Soil Mechanics & Foundations", aliases: ["soil", "soilmechanicsfoundations", "soilmechanics", "foundations", "geotech"] },
  { key: "Survey", name: "Surveying", aliases: ["survey", "surveying"] },
  { key: "Highway", name: "Highway Engineering", aliases: ["highway", "highwayengineering"] },
  { key: "Railway", name: "Railway, Airport & Tunnels", aliases: ["railway", "railwayairporttunnels", "railwayairport", "airport", "rail", "tunnels"] },
  { key: "Construction", name: "Construction Equipments", aliases: ["construction", "constructionequipments", "equipments", "equipment"] },
  { key: "Unclassified", name: "Unclassified", aliases: ["unclassified"] },
];

const PALETTES = [
  "spectrum", "teal", "indigo", "forest", "sand", "rose",
  "slate", "aurora", "sunset", "lagoon", "orchid",
] as const;

const CSCHEMES = ["spectrum", "cream", "mint", "sky", "rose", "sand", "slate"] as const;

const PLAN_RANGES = ["daywise", "weekwise", "fortnight", "monthwise"] as const;
const PLAN_RANGE_ALIASES: Record<string, string> = {
  daily: "daywise", day: "daywise",
  weekly: "weekwise", week: "weekwise",
  fortnightly: "fortnight", fortnight: "fortnight",
  monthly: "monthwise", month: "monthwise",
};

const PROG_METRICS = ["cards", "questions", "qattempted", "theory", "accuracy", "attempts"] as const;
const PROG_METRIC_ALIASES: Record<string, string> = {
  cards: "cards",
  questions: "questions",
  "questions attempted": "qattempted", attempted: "qattempted",
  theory: "theory", "theory cards": "theory",
  accuracy: "accuracy",
  attempts: "attempts",
};

const COLOUR_NAMES: Record<string, string> = {
  black: "#000000", white: "#FFFFFF", red: "#DC2626", blue: "#2563EB",
  green: "#16A34A", teal: "#0D9488", purple: "#7C3AED", violet: "#8B5CF6",
  indigo: "#4F46E5", pink: "#EC4899", rose: "#F43F5E", orange: "#EA580C",
  yellow: "#EAB308", gold: "#D97706", brown: "#92400E", grey: "#6B7280",
  gray: "#6B7280", cyan: "#0891B2", sky: "#0284C7", lime: "#65A30D",
  navy: "#1E3A8A", maroon: "#7F1D1D", mint: "#059669", forest: "#166534",
  sand: "#A8A29E", slate: "#475569", lavender: "#A78BFA", peach: "#FB923C",
  cream: "#F5F0E6", magenta: "#D946EF", turquoise: "#14B8A6",
};

/* ---------------- helpers ---------------- */

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function clean(message: string): string {
  return message.trim().replace(/\s+/g, " ");
}

/** True when the message carries an explicit change verb. "Show"
 *  counts: "show planner weekwise" is a change request in the
 *  assistant's context, and every intent below also needs its own
 *  recognised target, so "show me …" doubts don't match. */
const CHANGE_VERB = /\b(change|switch|set|show|make|turn|put|use|go|move|start|end|stop|mark|tag|retag|re-?tag|delete|remove|clear|enable|disable|apply)\b/i;

function resolveSubject(token: string): { key: string; name: string } | null {
  const n = norm(token);
  if (!n) return null;
  for (const s of SUBJECTS) {
    if (norm(s.key) === n || norm(s.name) === n || s.aliases.includes(n)) {
      return { key: s.key, name: s.name };
    }
  }
  return null;
}

function subjectListText(): string {
  return SUBJECTS.map((s) => s.name).join(", ");
}

function parseColour(token: string): string | null {
  const t = token.trim();
  const hex = t.match(/#([0-9a-f]{6}|[0-9a-f]{3})\b/i);
  if (hex) {
    let h = hex[1] as string;
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    return `#${h.toUpperCase()}`;
  }
  const name = norm(t);
  return COLOUR_NAMES[name] ?? null;
}

function isAffirmative(message: string): boolean {
  const m = clean(message).toLowerCase().replace(/[.!]+$/, "");
  if (/^(yes|yeah|yep|sure|ok|okay|confirm|confirmed|do it|go ahead|please do it|delete it|yes delete it|yes clear it|clear it)$/.test(m)) {
    return true;
  }
  return /\byes\b/.test(m) && /\b(delete|clear|confirm|do it)\b/.test(m);
}

/** The pending confirmation prompt in the history, if the last
 *  assistant message asked to confirm a destructive action. */
function pendingConfirmation(history: ChangeHistoryEntry[]): { kind: "deleteFile" | "clearDoubts"; file?: string } | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    if (!h || h.role !== "a") continue;
    const t = h.text;
    const del = t.match(/Confirm deletion: this will permanently delete your uploaded file "([^"]+)"/);
    if (del) return { kind: "deleteFile", file: del[1] };
    if (/Confirm: this will clear our whole conversation here/.test(t)) {
      return { kind: "clearDoubts" };
    }
    // Any other assistant message since means the prompt is no
    // longer the open question — stop at the newest assistant turn.
    return null;
  }
  return null;
}

const done = (reply: string): ChangeOutcome => ({ handled: true, reply, changed: true });
const info = (reply: string): ChangeOutcome => ({ handled: true, reply, changed: false });

/* ---------------- the parser ---------------- */

export async function tryChangeIntent(
  message: string,
  ctx: ChangeContext,
): Promise<ChangeOutcome> {
  const text = clean(message);
  const lower = text.toLowerCase();

  // 1. An affirmative answer to a pending confirmation prompt
  //    executes the gated action — nothing else runs first.
  if (isAffirmative(text)) {
    const pending = pendingConfirmation(ctx.history);
    if (pending?.kind === "deleteFile" && pending.file) {
      const res = (await ctx.exec("getUploaded", {})) as { files?: { name: string; count: number }[] };
      const found = (res.files ?? []).find((f) => f.name === pending.file);
      if (!found) return info(`That file is already gone — I couldn't find an uploaded file called "${pending.file}".`);
      await ctx.exec("deleteUploadedFile", { filename: pending.file });
      return done(`Done — I deleted your uploaded file "${pending.file}" (${found.count} card${found.count === 1 ? "" : "s"}).`);
    }
    if (pending?.kind === "clearDoubts") {
      await ctx.exec("clearDoubts", {});
      return done("Done — our conversation here is cleared.");
    }
  }

  // 2. Destructive requests: prompt first, execute only with an
  //    explicit confirmation in the same message or the follow-up.
  //    Matched against the original text (case-insensitive) so file
  //    names and subjects keep the user's capitalisation in replies.
  const deleteFile = text.match(
    /^(please\s+)?(delete|remove)\s+(the\s+|my\s+)?(uploaded\s+)?file\s+["“]?(.+?)["”]?$/i,
  ) ?? text.match(/^(please\s+)?(delete|remove)\s+(my\s+)?upload(ed)?\s+["“]?(.+?)["”]?$/i);
  if (deleteFile) {
    const file = (deleteFile[5] ?? deleteFile[4] ?? "").trim();
    if (!file) return info("Which uploaded file should I delete? Tell me its exact file name.");
    const res = (await ctx.exec("getUploaded", {})) as { files?: { name: string; count: number }[] };
    const found = (res.files ?? []).find((f) => f.name.toLowerCase() === file.toLowerCase());
    if (!found) {
      const names = (res.files ?? []).map((f) => `"${f.name}"`).join(", ");
      return info(
        `I couldn't find an uploaded file called "${file}".` +
          (names ? ` Your uploaded files are: ${names}.` : " You have no uploaded files."),
      );
    }
    if (/\b(yes|confirm|i'?m sure|definitely)\b/.test(lower)) {
      await ctx.exec("deleteUploadedFile", { filename: found.name });
      return done(`Done — I deleted your uploaded file "${found.name}" (${found.count} card${found.count === 1 ? "" : "s"}).`);
    }
    return info(
      `Confirm deletion: this will permanently delete your uploaded file "${found.name}" (${found.count} card${found.count === 1 ? "" : "s"}). ` +
        `Reply "yes, delete it" to confirm, or anything else to cancel.`,
    );
  }
  if (/\b(clear|delete)\b/.test(lower) && /\b(conversation|chat|history|doubts)\b/.test(lower) && CHANGE_VERB.test(lower)) {
    if (/\b(yes|confirm|i'?m sure|definitely)\b/.test(lower)) {
      await ctx.exec("clearDoubts", {});
      return done("Done — our conversation here is cleared.");
    }
    return info(
      `Confirm: this will clear our whole conversation here. Reply "yes, clear it" to confirm, or anything else to cancel.`,
    );
  }

  // 3. Refusals: no chat path exists for these, and none is added.
  if (/\b(reset|wipe)\b/.test(lower) && /\b(stats|progress|marks|everything|all)\b/.test(lower)) {
    return info("I can't reset your progress or stats from the chat — that's deliberately not something the assistant does. Your progress stays as it is.");
  }
  if (/\b(delete|remove)\b/.test(lower) && /\b(card|question|theory|section|feature|tab)\b/.test(lower) && !/upload/.test(lower)) {
    return info("I can't delete cards, questions or sections from the deck — the assistant only changes settings, marks and tags. Tell me what you'd like changed instead and I'll do that.");
  }

  const needsCard = (): ChangeOutcome | null => {
    if (ctx.currentCard) return null;
    return info("I need to know which card you mean — open the card first and tap “Ask about this”, then ask me again.");
  };

  // 4. "This card" intents — need the card the assistant was opened from.
  const markCard = lower.match(
    /\bmark\b.{0,24}\b(this|the|current|it)\b.{0,12}\bcard\b.{0,20}\b(got it|got|still shaky|shaky)\b/,
  ) ?? lower.match(/\bmark\b.{0,12}\b(this|it)\b.{0,12}\b(got it|got|still shaky|shaky)\b/);
  if (markCard) {
    const blocked = needsCard();
    if (blocked) return blocked;
    const card = ctx.currentCard as ChangeCardContext;
    const mark = /shaky/.test(markCard[2] ?? markCard[0]) ? "shaky" : "got";
    const isTheory = card.kind === "theory";
    await ctx.exec("setMark", { cardId: card.id, mark, day: ctx.today, isTheory, attempt: false });
    return done(
      `Done — I marked "${card.title || card.subjName}" as ${mark === "got" ? "Got it" : "Still shaky"}.`,
    );
  }
  if (/\bmark\b/.test(lower) && /\b(this|the|current)\b/.test(lower) && /\b(theory)\b/.test(lower) && /\b(read|done|complete)\b/.test(lower)) {
    const blocked = needsCard();
    if (blocked) return blocked;
    const card = ctx.currentCard as ChangeCardContext;
    if (card.kind !== "theory") {
      return info("That card is a question card, not a theory card — question cards are marked “Got it” or “Still shaky” instead. Say “mark this card got it” and I'll do that.");
    }
    await ctx.exec("markTheoryRead", { cardId: card.id, day: ctx.today });
    return done(`Done — I marked the theory card "${card.title || card.subjName}" as read.`);
  }
  const retag = text.match(
    /\b(re-?tag|retag|move|reclassify)\b.{0,24}\b(this|the|current|it)\b.{0,12}\bcard\b.{0,8}\b(to|as|under)\b\s+(.+)$/i,
  ) ?? text.match(/\b(this|the|current)\b.{0,8}\bcard\b.{0,16}\b(should be|belongs to|belongs in|is)\b\s+(.+)$/i);
  if (retag) {
    const blocked = needsCard();
    if (blocked) return blocked;
    const card = ctx.currentCard as ChangeCardContext;
    const subjText = (retag[4] ?? retag[3] ?? "").replace(/[.!?]+$/, "").trim();
    const subj = resolveSubject(subjText);
    if (!subj) {
      return info(`I don't recognise "${subjText}" as a subject. The subjects are: ${subjectListText()}.`);
    }
    await ctx.exec("setCardTag", { cardId: card.id, subj: subj.key });
    return done(`Done — I re-tagged "${card.title || card.subjName}" as ${subj.name}.`);
  }

  // 5. Theme / design / palette / colour scheme / fluid colours.
  if (/\b(theme|dark mode|light mode|system theme)\b/.test(lower) || /^(dark|light|system)\s*(mode|theme)?$/.test(lower)) {
    if (!CHANGE_VERB.test(lower) && !/^(dark|light|system)\s*(mode|theme)?$/.test(lower)) return { handled: false };
    const theme = /\bdark\b/.test(lower) ? "dark" : /\blight\b/.test(lower) ? "light" : /\bsystem\b/.test(lower) || /\bauto\b/.test(lower) ? "system" : null;
    if (!theme) return info("Which theme — dark, light, or system? For example: “change theme to dark”.");
    await ctx.exec("setTheme", { theme });
    return done(`Done — your theme is now ${theme}.`);
  }
  if (/\b(design|dashboard|classic)\b/.test(lower) && CHANGE_VERB.test(lower)) {
    const design = /\bdashboard\b/.test(lower) ? "dashboard" : /\bclassic\b/.test(lower) ? "classic" : null;
    if (!design) return info("Which design — Classic or Dashboard? For example: “switch to Dashboard design”.");
    await ctx.exec("setDesign", { design });
    return done(`Done — your design is now ${design === "dashboard" ? "Dashboard" : "Classic"}.`);
  }
  const paletteM = lower.match(/\bpalet(?:te)?\b.{0,20}\b(spectrum|teal|indigo|forest|sand|rose|slate|aurora|sunset|lagoon|orchid)\b/);
  if (paletteM && CHANGE_VERB.test(lower)) {
    const palette = paletteM[1] as string;
    await ctx.exec("setPalette", { palette });
    return done(`Done — your Dashboard palette is now ${palette}.`);
  }
  const cschemeM = lower.match(/\b(colou?r\s*scheme|scheme)\b.{0,20}\b(spectrum|cream|mint|sky|rose|sand|slate)\b/);
  if (cschemeM && CHANGE_VERB.test(lower)) {
    const cscheme = cschemeM[2] as string;
    await ctx.exec("setCscheme", { cscheme });
    return done(`Done — your Classic colour scheme is now ${cscheme}.`);
  }
  // "Fluid Mechanics" (a subject) must not trip this: the trigger
  // is "accent" or the words "fluid colour" together, never bare
  // "fluid" on its own.
  if ((/\baccent\b/.test(lower) || /\bfluid\s*colou?r\b/.test(lower)) && CHANGE_VERB.test(lower)) {
    if (/\b(clear|remove|reset)\b/.test(lower)) {
      await ctx.exec("setFluidColor", { accent: "" });
      return done("Done — I cleared your fluid accent colour.");
    }
    const colourToken = lower.match(/#[0-9a-f]{3,6}\b/)?.[0]
      ?? lower.match(/\bto\s+([a-z]+)\b/)?.[1]
      ?? lower.match(/\b(accent|colour|color)\s+(?:is\s+|to\s+)?([a-z]+)\b/)?.[2];
    const second = lower.match(/\b(?:and|with|plus)\s+([a-z]+|#[0-9a-f]{3,6})\b/)?.[1];
    const accent = colourToken ? parseColour(colourToken) : null;
    if (!accent) {
      return info("Which colour? Give me a hex code like #0D9488 or a colour name like teal — for example: “set accent colour to #0D9488”.");
    }
    const accent2 = second ? parseColour(second) : "";
    await ctx.exec("setFluidColor", { accent, accent2: accent2 ?? "" });
    return done(
      accent2
        ? `Done — your fluid colours are now ${accent} and ${accent2}.`
        : `Done — your fluid accent colour is now ${accent}.`,
    );
  }

  // 6. Planner range / metric.
  const rangeM = lower.match(/\b(planner|plan)\b.{0,24}\b(daywise|weekwise|fortnight|monthwise|daily|weekly|fortnightly|monthly|day|week|month)\b/);
  if (rangeM && CHANGE_VERB.test(lower)) {
    const raw = rangeM[2] as string;
    const planRange = (PLAN_RANGES as readonly string[]).includes(raw) ? raw : PLAN_RANGE_ALIASES[raw];
    if (!planRange) return info("Which planner view — Daywise, Weekwise, Fortnight or Monthwise?");
    await ctx.exec("setPlanRange", { planRange });
    return done(`Done — your planner now shows the ${planRange} view.`);
  }
  const metricM = lower.match(/\b(progress|metric|show)\b.{0,24}\bby\b.{0,16}\b(cards|questions attempted|questions|theory cards|theory|accuracy|attempts)\b/);
  if (metricM && CHANGE_VERB.test(lower)) {
    const progMetric = PROG_METRIC_ALIASES[metricM[2] as string];
    if (!progMetric) return info("Show progress by what — cards, questions, questions attempted, theory, accuracy or attempts?");
    await ctx.exec("setProgMetric", { progMetric });
    return done(`Done — your progress now shows by ${metricM[2]}.`);
  }

  // 7. Daily subjects.
  if (/\btoday'?s subjects?\b/.test(lower) && CHANGE_VERB.test(lower)) {
    const rest = text.split(/today'?s subjects?\s*(to|:|are|=)?\s*/i)[2] ?? "";
    const parts = rest.split(/,|\band\b/).map((p) => p.replace(/[.!?]+$/, "").trim()).filter(Boolean);
    if (!parts.length) return info("Which subjects for today? For example: “set today's subjects to CPM and Fluid Mechanics”.");
    const resolved: { key: string; name: string }[] = [];
    const unknown: string[] = [];
    for (const p of parts) {
      const s = resolveSubject(p);
      if (s) resolved.push(s);
      else unknown.push(p);
    }
    if (!resolved.length) {
      return info(`I don't recognise ${unknown.map((u) => `"${u}"`).join(", ")} as subject${unknown.length > 1 ? "s" : ""}. The subjects are: ${subjectListText()}.`);
    }
    if (resolved.length > 6) return info("I can set at most 6 subjects for today — which ones should I keep?");
    await ctx.exec("setDailySubjects", { day: ctx.today, subjects: resolved.map((r) => r.key) });
    return done(
      `Done — today's subjects are now ${resolved.map((r) => r.name).join(", ")}.` +
        (unknown.length ? ` (I didn't recognise ${unknown.map((u) => `"${u}"`).join(", ")} — those were left out.)` : ""),
    );
  }

  // 8. Web access.
  if (/\bweb\b/.test(lower) && /\b(answers?|search|access)\b/.test(lower) && CHANGE_VERB.test(lower)) {
    const on = /\b(on|enable|enabled|allow)\b/.test(lower) && !/\boff\b/.test(lower);
    const off = /\b(off|disable|disabled|stop)\b/.test(lower);
    if (!on && !off) return info("Should web answers be on or off? For example: “turn web answers off”.");
    await ctx.exec("setWebAccess", { on });
    return done(`Done — web answers are now ${on ? "on" : "off"}.`);
  }

  // 9. Breaks.
  const breakStart = lower.match(/\b(start|take|begin)\b.{0,16}\b(\d{1,3})\s*(min|mins|minute|minutes)\b.{0,12}\bbreak\b/);
  if (breakStart) {
    const minutes = Math.min(240, Math.max(1, parseInt(breakStart[2] as string, 10)));
    await ctx.exec("startBreak", { minutes });
    return done(`Done — your ${minutes}-minute break has started. The leave counter is paused until it ends.`);
  }
  if (/\b(end|stop|cancel|finish)\b/.test(lower) && /\bbreak\b/.test(lower) && CHANGE_VERB.test(lower)) {
    await ctx.exec("endBreak", {});
    return done("Done — your break has ended.");
  }

  return { handled: false };
}

/** One plain sentence describing an executed change action, for the
 *  LLM tool-calling path (api/lib/agent.ts) — same wording family as
 *  the deterministic parser above. */
export function describeChange(action: string, args: Record<string, unknown>): string {
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  switch (action) {
    case "setTheme": return `theme is now ${s(args["theme"])}.`;
    case "setDesign": return `design is now ${s(args["design"]) === "dashboard" ? "Dashboard" : "Classic"}.`;
    case "setPalette": return `Dashboard palette is now ${s(args["palette"])}.`;
    case "setCscheme": return `Classic colour scheme is now ${s(args["cscheme"])}.`;
    case "setFluidColor": {
      const a = s(args["accent"]);
      const b = s(args["accent2"]);
      return a ? (b ? `fluid colours are now ${a} and ${b}.` : `fluid accent colour is now ${a}.`) : "fluid accent colour is cleared.";
    }
    case "setPlanRange": return `planner now shows the ${s(args["planRange"])} view.`;
    case "setProgMetric": return `progress now shows by ${s(args["progMetric"])}.`;
    case "setDailySubjects": {
      const list = Array.isArray(args["subjects"]) ? (args["subjects"] as unknown[]).filter((x): x is string => typeof x === "string") : [];
      const names = list.map((k) => SUBJECTS.find((x) => x.key === k)?.name ?? k);
      return `today's subjects are now ${names.join(", ") || "cleared"}.`;
    }
    case "setWebAccess": return `web answers are now ${args["on"] === true ? "on" : "off"}.`;
    case "startBreak": return `${String(args["minutes"] ?? "?")}-minute break has started.`;
    case "endBreak": return "break has ended.";
    case "setMark": {
      const m = s(args["mark"]);
      return `card ${String(args["cardId"] ?? "")} is marked ${m === "got" ? "Got it" : "Still shaky"}.`;
    }
    case "setCardTag": {
      const k = s(args["subj"]);
      return `card ${String(args["cardId"] ?? "")} is now filed under ${SUBJECTS.find((x) => x.key === k)?.name ?? k}.`;
    }
    case "markTheoryRead": return `theory card ${String(args["cardId"] ?? "")} is marked as read.`;
    default: return "change applied.";
  }
}

/** Actions the LLM tool may call (api/lib/agent.ts). Destructive
 *  actions are deliberately absent — the model cannot delete files,
 *  clear the conversation or reset anything; for those it must ask
 *  the user to confirm in words, and the deterministic parser above
 *  handles the confirmed follow-up. */
export const CHANGE_TOOL_ACTIONS = [
  "setTheme", "setDesign", "setPalette", "setCscheme", "setFluidColor",
  "setPlanRange", "setProgMetric", "setDailySubjects", "setWebAccess",
  "startBreak", "endBreak", "setMark", "setCardTag", "markTheoryRead",
] as const;
