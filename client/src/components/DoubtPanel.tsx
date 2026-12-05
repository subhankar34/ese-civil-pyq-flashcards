// AI assistant panel ("Ask AI"). Three things, and nothing else:
// (1) answer doubts and explain topics — the agentChat action
// reasons over evidence retrieved from the notes by lib/doubt
// and must cite it; while the user's internet permission is on (the
// "Web answers" toggle below the mode buttons, saved server-side),
// the action also searches the live web, so a topic the notes don't
// cover can still be answered from cited web sources instead of a
// plain "not in your notes" — and (2) generate one new practice
// question from the notes evidence, shown with its answer behind a
// reveal — and (3) make changes the user asks for (theme, colours,
// planner, daily subjects, breaks, marking/re-tagging the card in
// front of them), executed server-side through the normal actions
// on this visitor's state only, with the reply saying what changed.
// Destructive changes need the user to confirm in the conversation
// first. There is no navigation, no plan/progress reporting and no
// other capability. The conversation is persisted on the server
// through props.api exactly like the old doubt history. If the model
// call fails, a local fallback keeps doubts and question generation
// working: answers fall back to the deterministic notes answer
// (lib/doubt's buildAnswer) and question generation falls back to
// the deck's own generator (lib/agent's localQuestionHtml, built
// purely from notes content); a change request made offline is told
// plainly it needs a connection.

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { agentEvidence, buildAnswer } from "../lib/doubt";
import {
agentEvidencePayload,
generatedQuestionHtml,
localQuestionHtml,
looksLikeChangeRequest,
replyHtml,
webSourcesHtml,
} from "../lib/agent";
import type { CurrentCardContext } from "../lib/agent";
import type { Card, NoteSection } from "../lib/deck";
import { todayStr } from "../lib/deck";
import type { ProgressApi } from "../lib/progress";
import { Html } from "../lib/ui";

type Mode = "answer" | "generate";

const ANSWER_CHIPS = [
  "Explain bearing capacity",
  "Difference between CPM and PERT",
  "Formula for critical depth",
  "Why does C3A cause flash setting?",
  "Change theme to dark",
];

const GENERATE_CHIPS = [
  "Generate a question on bearing capacity",
  "Generate a question on critical depth",
  "Make an MCQ on CPM and PERT",
  "New question on IS codes",
];

function greetingHtml(webAccess: boolean): string {
  return (
    "<p><b>I'm your AI assistant — I do three things.</b></p>" +
    "<p><b>Answer doubts:</b> ask anything — a topic (“bearing capacity”), a formula, a difference (“difference between CPM and PERT”), a reason (“why does C3A cause flash setting”), an IS code. Answers come first from your notes and cite the source" +
    (webAccess
      ? "; when your notes don't cover a topic, I search the web and answer from there instead, saying so and linking the sources I used.</p>"
      : "; if a topic isn't covered, I'll say so plainly. Web answers are off — turn them on below to let me search the internet too.</p>") +
    "<p><b>Generate questions:</b> switch to “Generate a question”, name a topic, and I'll write one new ESE-style question from your notes — attempt it, then reveal the answer and explanation.</p>" +
    "<p><b>Make changes:</b> ask me to change things — “change theme to dark”, “set today's subjects to CPM and Fluid Mechanics”, “mark this card got it”, “re-tag this card as SOM”. I do it and say what changed. Anything destructive, like deleting an uploaded file, needs you to confirm first.</p>" +
    "<p>That's all — I don't navigate the deck or track your plan.</p>"
  );
}

interface DoubtPanelProps {
  api: ProgressApi;
  open: boolean;
  prefill: string;
  prefillNonce: number;
  /** The card the panel was opened from, if any — the assistant
   *  uses it for "this card" changes (mark it, re-tag it). */
  currentCard: CurrentCardContext | null;
  uploadedCards: Card[];
  uploadedNotes: NoteSection[];
  onClose: () => void;
  /** Open a card the deterministic fallback answer links to (its
   *  source theory card / related PYQs). The AI replies themselves
   *  carry no navigation. */
  onOpenCard: (id: number) => void;
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/** The topic to retrieve evidence for: in generate mode, strip the
 *  "generate a question on …" framing so retrieval sees the topic. */
function evidenceQuery(text: string, mode: Mode): string {
  if (mode !== "generate") return text;
  const t = text
    .replace(/^(please\s+)?(generate|make|create|give me|write)\s+(a\s+|an\s+|one\s+)?(new\s+)?(practice\s+)?(question|mcq|questions)\s+(on|about|for|from)?\s*/i, "")
    .trim();
  return t.length >= 3 ? t : text;
}

export function DoubtPanel(props: DoubtPanelProps) {
  const { api: progressApi, open } = props;
  const queryClient = useQueryClient();
  const doubts = progressApi.prog.doubts;
  const webAccess = progressApi.prog.webAccess;
  const [input, setInput] = useState("");
  const [mode, setMode] = useState<Mode>("answer");
  const [inputError, setInputError] = useState("");
  const [clearedNote, setClearedNote] = useState(false);
  const [busy, setBusy] = useState(false);
  const msgsRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const lastNonce = useRef(0);

  // Pre-fill from "Ask about this" on a card — always an answer request.
  useEffect(() => {
    if (props.prefillNonce !== lastNonce.current) {
      lastNonce.current = props.prefillNonce;
      if (props.prefill) {
        setInput(props.prefill);
        setMode("answer");
      }
    }
  }, [props.prefill, props.prefillNonce]);

  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = "hidden";
    const t = setTimeout(() => {
      if (msgsRef.current) msgsRef.current.scrollTop = msgsRef.current.scrollHeight;
      inputRef.current?.focus({ preventScroll: true });
    }, 60);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      document.removeEventListener("keydown", onKey);
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open ]);

  useEffect(() => {
    if (open && msgsRef.current) msgsRef.current.scrollTop = msgsRef.current.scrollHeight;
  }, [doubts.length, open, busy]);

  async function submit(text: string, forMode: Mode) {
    const q = text.trim();
    if (!q) {
      setInputError(
        forMode === "generate"
          ? "Name a topic first — for example “bearing capacity”."
          : "Type a doubt or a topic first — for example “bearing capacity”.",
      );
      return;
    }
    if (busy) return;
    setInputError("");
    setClearedNote(false);
    setInput("");
    setBusy(true);
    try {
      const ev = agentEvidence(evidenceQuery(q, forMode), {
        cards: props.uploadedCards,
        notes: props.uploadedNotes,
      });
      const history = doubts.slice(-6).map((m) =>
        m.r === "u"
          ? { role: "u" as const, text: (m.t ?? "").slice(0, 1200) }
          : { role: "a" as const, text: stripHtml(m.h ?? "").slice(0, 1200) },
      );
      const res = await api.agentChat({
        message: q,
        mode: forMode,
        evidence: agentEvidencePayload(ev),
        history,
        currentCard: props.currentCard ?? undefined,
        day: todayStr(),
      });
      let html = replyHtml(res.reply);
      html += webSourcesHtml(res.webSources ?? []);
      if (res.question) html += generatedQuestionHtml(res.question);
      progressApi.addDoubtTurn(q, html);
      // A change the assistant just made (theme, mark, tag, daily
      // subjects, …) must show immediately — refetch progress.
      if (res.changed) void queryClient.invalidateQueries({ queryKey: ["progress"] });
    } catch {
      // The assistant couldn't be reached — a change request cannot
      // execute offline, so say so instead of answering it from the
      // notes. Doubts and question generation keep working locally.
      if (looksLikeChangeRequest(q)) {
        progressApi.addDoubtTurn(
          q,
          "<p>That change needs a connection — I'm offline right now, so I can't make it. Try again once you're back online and I'll do it.</p>",
        );
      } else if (forMode === "generate") {
        const html = localQuestionHtml(props.uploadedCards);
        progressApi.addDoubtTurn(
          q,
          html ??
            "<p>No question could be built from the notes content in the deck right now — try again, or ask a doubt instead.</p>",
        );
      } else {
        let html: string;
        try {
          html = (buildAnswer(q, {
            cards: props.uploadedCards,
            notes: props.uploadedNotes,
          }) as { html: string }).html;
        } catch {
          html =
            "<p>Something went wrong searching the notes for that one — try rewording it as a topic, a formula, or a difference between two topics.</p>";
        }
        progressApi.addDoubtTurn(q, html);
      }
    } finally {
      setBusy(false);
      setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 30);
    }
  }

  function onMsgsClick(e: ReactMouseEvent) {
    let el = e.target as HTMLElement | null;
    while (
      el && el !== msgsRef.current &&
      !el.getAttribute("data-open") && !el.getAttribute("data-ask")
    ) {
      el = el.parentElement;
    }
    if (!el || el === msgsRef.current) return;
    const openId = el.getAttribute("data-open");
    const ask = el.getAttribute("data-ask");
    if (openId != null) props.onOpenCard(parseInt(openId, 10));
    else if (ask) void submit(ask, "answer");
  }

  if (!open) return null;
  const hasHistory = doubts.length > 0;
  const chips = mode === "generate" ? GENERATE_CHIPS : ANSWER_CHIPS;

  return (
    <div className="ask-panel" role="dialog" aria-modal="true" aria-label="AI assistant — answers doubts, generates questions and makes changes">
      <div className="ask-back" onClick={props.onClose} />
      <div className="ask-sheet">
        <div className="ask-head">
          <div>
            <div className="ask-kicker">AI assistant</div>
            <div className="ask-title">Answers, questions &amp; changes</div>
            <div className="ask-sub">
              Three things: doubts answered from your notes — theory cards, formulas, data, IS codes, PYQ
              explanations and the full notes text, with the source cited
              {webAccess
                ? " — and, when your notes don't cover a topic, from the web, with the sources linked"
                : ""}
              {" "}— new practice questions generated from the same notes — and changes you ask for, like
              switching the theme, setting today's subjects, or marking the card in front of you.
            </div>
          </div>
          <div className="ask-headbtns">
            <button
              type="button"
              onClick={() => {
                progressApi.clearDoubts();
                setClearedNote(true);
              }}
            >
              Clear
            </button>
            <button type="button" aria-label="Close assistant" onClick={props.onClose}>✕</button>
          </div>
        </div>

        <div className="ask-msgs" ref={msgsRef} onClick={onMsgsClick}>
          {!hasHistory && (
            <div className="ask-msg bot">
              <Html
                html={
                  clearedNote
                    ? "<p>Conversation cleared. Ask me a doubt, or switch to “Generate a question” and name a topic.</p>"
                    : greetingHtml(webAccess)
                }
              />
            </div>
          )}
          {doubts.map((m, i) =>
            m.r === "u" ? (
              <div className="ask-msg user" key={i}>{m.t}</div>
            ) : (
              <div className="ask-msg bot" key={i}>
                <Html html={m.h ?? ""} />
              </div>
            ),
          )}
          {busy && (
            <div className="ask-msg bot ask-thinking" aria-live="polite">
              {webAccess && mode === "answer" ? "Checking your notes and the web" : "Thinking"}
              <span className="ask-dots"><span>.</span><span>.</span><span>.</span></span>
            </div>
          )}
        </div>

        {!hasHistory && !busy && (
          <div className="ask-chips">
            {chips.map((q) => (
              <button key={q} type="button" className="ask-chip" onClick={() => void submit(q, mode)}>
                {q}
              </button>
            ))}
          </div>
        )}

        {inputError && (
          <div className="ask-error" role="alert">{inputError}</div>
        )}
        <div className="ask-modes" role="group" aria-label="Assistant mode">
          <button
            type="button"
            className={"ask-modebtn" + (mode === "answer" ? " on" : "")}
            aria-pressed={mode === "answer"}
            onClick={() => setMode("answer")}
          >
            Answer a doubt
          </button>
          <button
            type="button"
            className={"ask-modebtn" + (mode === "generate" ? " on" : "")}
            aria-pressed={mode === "generate"}
            onClick={() => setMode("generate")}
          >
            Generate a question
          </button>
        </div>
        <div className="ask-webrow">
          <span className="ask-web-label">
            Web answers — let the assistant search the internet when your notes don't cover a doubt
          </span>
          <button
            type="button"
            className={"ask-modebtn ask-webbtn" + (webAccess ? " on" : "")}
            aria-pressed={webAccess}
            aria-label={
              webAccess
                ? "Web answers are on — tap to turn them off"
                : "Web answers are off — tap to turn them on"
            }
            onClick={() => progressApi.setWebAccess(!webAccess)}
          >
            {webAccess ? "On" : "Off"}
          </button>
        </div>
        <form
          className="ask-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(input, mode);
          }}
        >
          <label className="ask-sr" htmlFor="askInput">Ask the assistant</label>
          <input
            name="message"
            minLength={1}
            required
            maxLength={2000}
            ref={inputRef}
            className="ask-input"
            id="askInput"
            placeholder={
              mode === "generate"
                ? "Name a topic — e.g. bearing capacity…"
                : "Ask a doubt — e.g. bearing capacity…"
            }
            autoComplete="off"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              if (inputError) setInputError("");
            }}
          />
          <button className="ask-send" type="submit" disabled={busy}>
            {busy ? "…" : mode === "generate" ? "Generate" : "Send"}
          </button>
        </form>
      </div>
    </div>
  );
}
