// AI assistant — client side. Three jobs: answering doubts,
// generating new practice questions from the notes, and making
// changes the user asks for (theme, colours, planner, daily
// subjects, breaks, marking/re-tagging the card in front of them).
// Answers are grounded first in the notes evidence retrieved by
// lib/doubt; while the user's internet permission is on, the server
// also searches the web and the answer may draw on those results —
// the consulted sources come back with the reply and are rendered
// below as real links (webSourcesHtml). Question generation stays
// notes-only. The assistant does not guide the user around the deck
// or report on their progress; a change it makes is applied through
// the normal server actions on this visitor's state only, and the
// reply says what changed.

import { esc, formatMath } from "./mathfmt";
import { rqGenerate } from "./randomq";
import type { Card } from "./deck";

/** The card the user is looking at when they open the assistant —
 *  sent with the agentChat request so the server can carry out
 *  "this card" changes (mark it, re-tag it, mark the theory read). */
export interface CurrentCardContext {
  id: number;
  kind: string;
  subjName: string;
  title: string;
}

/** Loose client-side check used only when the assistant cannot be
 *  reached at all: a change request made offline cannot execute, so
 *  the panel says so instead of answering it from the notes. The
 *  server's deterministic parser (api/lib/changes.ts) is the real
 *  decision-maker; this only shapes the offline fallback message. */
export function looksLikeChangeRequest(text: string): boolean {
  const t = text.toLowerCase();
  if (!/\b(change|switch|set|make|turn|move|start|end|stop|mark|re-?tag|delete|remove|clear|enable|disable)\b/.test(t)) {
    return false;
  }
  return /\b(theme|design|palette|colour|color|accent|fluid|planner|plan|subject|subjects|web|break|card|file|conversation|chat|history|dark|light|dashboard|classic)\b/.test(t);
}

/** The model's plain-text reply → safe HTML: escaped, **bold** kept,
 *  blank lines become paragraphs, single newlines line breaks. */
export function replyHtml(reply: string): string {
  return reply
    .split(/\n{2,}/)
    .map((para) => {
      const inner = esc(para.trim())
        .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
        .replace(/\n/g, "<br>");
      return inner ? `<p>${inner}</p>` : "";
    })
    .join("");
}

/** The web sources an answer consulted, rendered under the reply as
 *  real links. Titles and URLs arrive verbatim from the server's
 *  search results — they are escaped here, never rewritten — and the
 *  block is part of the saved conversation HTML, so the citations
 *  survive a reload exactly like the answer itself. */
export function webSourcesHtml(sources: { title: string; url: string }[]): string {
  if (!sources.length) return "";
  const links = sources
    .map(
      (s) =>
        `<a href="${esc(s.url)}" target="_blank" rel="noreferrer">${esc(s.title)}</a>`,
    )
    .join("");
  return `<div class="ask-websrc"><div class="ask-websrc-t">Web sources consulted</div>${links}</div>`;
}

/** One generated practice question, as the agentChat action returns it. */
export interface GeneratedQuestion {
  stem: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  cite: string;
}

const LETTERS = "ABCD";

/** Render a generated question into the saved conversation HTML: the
 *  stem and four options are shown; the answer and explanation sit
 *  behind a native <details> reveal so the user attempts first, then
 *  checks — and it still works from saved history after a reload. */
export function generatedQuestionHtml(q: GeneratedQuestion): string {
  const opts = q.options
    .map(
      (o, i) =>
        `<div class="genq-opt"><span class="optk">(${LETTERS[i] ?? ""})</span> ${formatMath(o)}</div>`,
    )
    .join("");
  const correct = q.options[q.correctIndex] ?? "";
  return (
    `<div class="genq">` +
    `<div class="genq-tag">New practice question · generated from your notes</div>` +
    `<div class="genq-stem">${formatMath(q.stem)}</div>` +
    `<div class="genq-opts">${opts}</div>` +
    `<details class="genq-reveal"><summary>Reveal answer &amp; explanation</summary>` +
    `<p><b>Answer: (${LETTERS[q.correctIndex] ?? ""}) ${formatMath(correct)}</b></p>` +
    (q.explanation ? `<p>${formatMath(q.explanation)}</p>` : "") +
    (q.cite ? `<div class="rq-cite">${esc(q.cite)}</div>` : "") +
    `</details></div>`
  );
}

/* ---------------- evidence payload for the action ---------------- */

interface RawEvidence {
  found: boolean;
  theoryCard: {
    id: number; title: string; subjName: string; keyPoints: string;
    trap: string; uploaded: boolean; sourceFile: string;
  } | null;
  chunks: { f: string; h: string; t: string }[];
  formulas: { eq: string; sym: string; card: string }[];
  data: { item: string; val: string; card: string }[];
  codes: { code: string; title: string; card: string }[];
  related: { id: number; kind: string; year: number | null; q: number | null; subjName: string; stem: string }[];
}

/** Shape lib/doubt's agentEvidence output into the agentChat request's
 *  evidence field (related PYQs become id + label pairs). */
export function agentEvidencePayload(ev: RawEvidence) {
  return {
    found: ev.found,
    theoryCard: ev.theoryCard,
    chunks: ev.chunks.slice(0, 3).map((ch) => ({ f: ch.f, h: ch.h, t: ch.t.slice(0, 1600) })),
    formulas: ev.formulas.slice(0, 5),
    data: ev.data.slice(0, 5),
    codes: ev.codes.slice(0, 5),
    related: ev.related.slice(0, 6).map((r) => ({
      id: r.id,
      label: r.kind === "uploaded" ? `Uploaded card — ${r.subjName}` : `ESE ${r.year} Q${r.q} — ${r.subjName}`,
    })),
  };
}

/* ---------------- local fallback (assistant unreachable) ----------------
   If the model call fails, question generation still works locally:
   the deck's own generator (lib/randomq) builds a question purely
   from the notes' theory, formulas, data and IS codes. Answering
   falls back to lib/doubt's deterministic notes answer in the panel. */

interface RqShape {
  kind: "mcq" | "recall";
  type: string;
  subjName: string;
  q: string;
  options?: string[];
  correct?: string;
  answer?: string;
  explain: string;
  cite: string;
}

/** A locally generated question as conversation HTML, or null when no
 *  question could be built from the deck's content. */
export function localQuestionHtml(uploadedCards: Card[]): string | null {
  // The assistant renders single-answer questions only, so re-draw past
  // MSQ file questions (they carry a correct set, no single correct).
  let rq = rqGenerate("all", uploadedCards, "all") as (RqShape & { msq?: boolean }) | null;
  for (let t = 0; t < 8 && rq?.msq; t++) {
    rq = rqGenerate("all", uploadedCards, "all") as (RqShape & { msq?: boolean }) | null;
  }
  if (!rq || rq.msq) return null;
  if (rq.kind === "mcq" && rq.options && rq.correct) {
    const correctIndex = rq.options.indexOf(rq.correct);
    if (correctIndex < 0) return null;
    return generatedQuestionHtml({
      stem: rq.q,
      options: rq.options,
      correctIndex,
      explanation: rq.explain,
      cite: rq.cite,
    });
  }
  // Recall question: prompt first, the notes' key point behind a reveal.
  return (
    `<div class="genq">` +
    `<div class="genq-tag">New practice question · generated from your notes</div>` +
    `<div class="genq-stem">${formatMath(rq.q)}</div>` +
    `<p>Say the key point out loud first — then reveal what the notes say.</p>` +
    `<details class="genq-reveal"><summary>Reveal answer</summary>` +
    `<p>${formatMath(rq.answer ?? "")}</p>` +
    (rq.cite ? `<div class="rq-cite">${esc(rq.cite)}</div>` : "") +
    `</details></div>`
  );
}
