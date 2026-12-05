// Shaky review: cards marked "Still shaky" collect here for a
// re-test, in two piles the user switches between at the top:
//   · Today's pile — cards marked shaky today (a wrong PYQ attempt, a
//     Still-shaky skip, or a manual Still shaky on a theory or
//     uploaded card).
//   · All-time pile — every card whose latest mark is still shaky,
//     whenever it was marked. This is the pile the cover's "Still-
//     shaky cards to revise" count names; before this pile existed
//     those cards had no re-test path once the day rolled over.
//
// How each card is re-tested:
//   · PYQ questions are re-attempted exactly as they are (+2 / −0.66).
//   · Theory cards and uploaded (Anki) cards get a fresh PYQ-style
//     question built around the card's own concept by lib/randomq's
//     rqForCard — key data, formulas, IS codes and concept points from
//     that card alone (uploaded flash cards draw their options from the
//     backs of the user's other uploaded cards).
//   · The few cards no question can be built for (uncovered cards, a
//     theory card with no usable key data) fall back to the reveal flow
//     with manual Got it / Still shaky.
// Passing the test saves a "got" mark, so the card leaves today's
// shaky pile (and the all-time pile). Failing saves "shaky" again —
// the card stays in the pile for a later round. Marks go through the
// same ProgressApi.markCard path as every other tab, so the cover,
// the trackers and the planner all follow.

import { useEffect, useMemo, useRef, useState } from "react";
import {
formatMath,
richText,
splitSubtopic,
stemHTML,
stemText,
theoryHTML,
} from "../lib/mathfmt";
import { figuresHTML, keyDataHTML, questionFigureHTML } from "../lib/cardSections";
import { notesHTML } from "../lib/fullnotes";
import { rqForCard } from "../lib/randomq";
import type { Card } from "../lib/deck";
import type { ClassicSchemePref, DesignPref, Mark, PalettePref, ProgressApi } from "../lib/progress";
import { Html, REDUCED_MOTION } from "../lib/ui";
import { FluidColorToggle } from "./FluidColorToggle";
import { ClassicSchemeToggle } from "./ClassicSchemeToggle";
import { DashboardNav } from "./DashboardBar";

interface GenQ {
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

interface ShakyReviewProps {
  api: ProgressApi;
  designPref: DesignPref;
  palettePref: PalettePref;
  cschemePref: ClassicSchemePref;
  fluidAccent: string;
  fluidAccent2: string;
  fluidRecents: string[];
  /** True while this view is the one on screen; the round's queue is
   *  snapshotted from the chosen pile's marks each time the view is
   *  entered. */
  active: boolean;
  /** Core deck (user subject tags applied) plus uploaded cards. */
  cards: Card[];
  uploadedCards: Card[];
  onCover: () => void;
}

function badgeFor(c: Card): { cls: string; text: string } {
  if (c.kind === "uploaded")
    return {
      cls: "badge uploaded",
      text: c.uplKind === "theory" ? "Uploaded · theory" : "Uploaded",
    };
  if (c.kind === "theory") return { cls: "badge theory", text: "Theory card" };
  if (c.kind === "uncovered")
    return { cls: "badge uncovered", text: `Uncovered · ESE ${c.year} Q${c.q}` };
  return { cls: "badge", text: `PYQ · ESE ${c.year} Q${c.q}` };
}

function cardLabel(c: Card): string {
  if (c.kind === "theory") return c.title ?? c.subjName;
  if (c.kind === "uploaded")
    return (c.uplKind === "theory" ? c.title : c.stem) ?? c.subjName;
  const t = stemText(c);
  return `ESE ${c.year} Q${c.q} — ${t.length > 90 ? t.slice(0, 90) + "…" : t}`;
}

export function ShakyReview(props: ShakyReviewProps) {
  const { api } = props;
  const byId = useMemo(() => {
    const m = new Map<number, Card>();
    for (const c of props.cards) m.set(c.id, c);
    return m;
  }, [props.cards]);

  const [queue, setQueue] = useState<number[]>([]);
  const [pos, setPos] = useState(0);
  const [results, setResults] = useState<Record<number, "cleared" | "kept">>({});
  const [roundKey, setRoundKey] = useState(0);
  // Which pile the current round re-tests: today's shaky marks, or
  // every card still marked shaky all-time.
  const [pile, setPile] = useState<"today" | "all">("today");

  // Per-card test state, reset whenever the card on screen changes.
  const [pick, setPick] = useState<number | null>(null);
  const [checked, setChecked] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [test, setTest] = useState<GenQ | null>(null);
  const [testFor, setTestFor] = useState(-1);

  const cardId = queue[pos] ?? null;
  const card = cardId != null ? byId.get(cardId) ?? null : null;

  /** The shaky ids of one pile, read live from saved progress:
   *  "today" reads today's marks, "all" the all-time marks. */
  function idsFor(mode: "today" | "all"): number[] {
    const src = mode === "today" ? api.prog.todayMarks : api.prog.marks;
    return props.cards.filter((c) => src[String(c.id)] === "shaky").map((c) => c.id);
  }
  // Live pile sizes for the switcher — these follow saved progress, so
  // a card cleared in a round drops out of both counts at once.
  const todayCount = idsFor("today").length;
  const allCount = idsFor("all").length;

  function startRound(mode: "today" | "all" = pile) {
    setPile(mode);
    setQueue(idsFor(mode));
    setPos(0);
    setResults({});
    setRoundKey((k) => k + 1);
    window.scrollTo({ top: 0 });
  }

  // Snapshot the pile each time the view is entered (marks made in the
  // other tabs since the last visit are included); leaving and coming
  // back starts a fresh round from the pile as it then stands. The
  // round opens on today's pile, or on the all-time pile when today
  // has none — the all-time cards are the ones the cover counts.
  const enteredRef = useRef(false);
  useEffect(() => {
    if (props.active && !enteredRef.current) {
      enteredRef.current = true;
      startRound(idsFor("today").length > 0 ? "today" : "all");
    }
    if (!props.active) enteredRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.active]);

  // Build this card's generated test (theory / uploaded cards only)
  // and reset the attempt state whenever the card changes.
  useEffect(() => {
    setPick(null);
    setChecked(false);
    setRevealed(false);
    if (card && (card.kind === "theory" || card.kind === "uploaded")) {
      setTest(rqForCard(card, props.uploadedCards) as GenQ | null);
    } else {
      setTest(null);
    }
    setTestFor(card?.id ?? -1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardId, roundKey]);

  const clearedCount = Object.values(results).filter((r) => r === "cleared").length;
  const keptCards = queue
    .map((id) => byId.get(id))
    .filter((c): c is Card => !!c && results[c.id] === "kept");
  const done = queue.length > 0 && pos >= queue.length;

  const hasOptions =
    !!card &&
    (card.kind === "pyq" || card.kind === "uncovered") &&
    Array.isArray(card.options) &&
    card.options.length === 4;
  const isAttemptPyq = hasOptions && card?.kind === "pyq" && !!card.ans;
  const correctIdx = card?.ans ? "ABCD".indexOf(card.ans) : -1;
  const isGen = !!card && (card.kind === "theory" || card.kind === "uploaded") && testFor === card.id;
  const genMcq = isGen && test?.kind === "mcq" ? test : null;
  const genRecall = isGen && test?.kind === "recall" ? test : null;
  // A theory / uploaded card whose test has not been built yet (the
  // build runs in an effect right after the card changes) shows a
  // brief pending state rather than flashing the reveal fallback.
  const testPending =
    !!card && (card.kind === "theory" || card.kind === "uploaded") && testFor !== card.id;
  const flow: "attempt" | "pick" | "genmcq" | "genrecall" | "reveal" | "pending" | null = !card
    ? null
    : testPending
      ? "pending"
      : isAttemptPyq
        ? "attempt"
        : genMcq
          ? "genmcq"
          : genRecall
            ? "genrecall"
            : hasOptions && card.kind === "uncovered"
              ? "pick"
              : "reveal";

  function recordResult(id: number, r: "cleared" | "kept") {
    setResults((prev) => ({ ...prev, [id]: r }));
  }
  function advance() {
    setPos((p) => p + 1);
    window.scrollTo({ top: 0, behavior: REDUCED_MOTION ? "auto" : "smooth" });
  }
  /** The verdict is the mark, exactly like the Questions tab: a pass
   *  saves "got" (the card leaves the pile), a miss saves "shaky"
   *  (it stays in the pile for later). */
  function decide(mark: Mark) {
    if (!card) return;
    api.markCard(card, mark);
    recordResult(card.id, mark === "got" ? "cleared" : "kept");
  }
  function checkPyq() {
    if (!card || pick == null || checked) return;
    setChecked(true);
    decide(pick === correctIdx ? "got" : "shaky");
  }
  function checkGen() {
    if (!card || !genMcq || pick == null || checked) return;
    setChecked(true);
    decide(genMcq.options?.[pick] === genMcq.correct ? "got" : "shaky");
  }
  /** Manual decision on a reveal / recall / pick card: mark, record
   *  and move on in one tap. */
  function manual(mark: Mark) {
    decide(mark);
    advance();
  }

  const isTheoryLike =
    !!card && (card.kind === "theory" || (card.kind === "uploaded" && card.uplKind === "theory"));
  const isUpFlash = !!card && card.kind === "uploaded" && card.uplKind !== "theory";
  const lastCard = pos >= queue.length - 1;

  /** The card's own theory / answer panels — shown after an attempt or
   *  a reveal so a missed card is re-learned, not just re-marked. */
  function cardPanels() {
    if (!card) return null;
    return (
      <>
        {!isUpFlash && card.kind !== "uploaded" && (
          <section className="panel">
            <h3>
              {card.kind === "theory"
                ? "Theory"
                : card.kind === "uncovered"
                  ? "Notes pointer — where this lives in your notes"
                  : "Theory — the rule this question tests"}
            </h3>
            {splitSubtopic(card.theory).label && (
              <Html className="subtopic" html={formatMath(splitSubtopic(card.theory).label)} />
            )}
            <Html html={theoryHTML(splitSubtopic(card.theory).body)} />
            <Html html={figuresHTML(card)} />
            <Html html={keyDataHTML(card)} />
            <Html html={notesHTML(card)} />
          </section>
        )}
        {!isUpFlash && card.kind === "uploaded" && (
          <section className="panel">
            <h3>Section — from your file</h3>
            <Html html={theoryHTML(card.theory)} />
            {(card.imgBack?.length ?? 0) > 0 && (
              <div className="upl-imgs">
                {(card.imgBack ?? []).map((u, i) => (
                  <img
                    key={i}
                    src={u}
                    alt={`Picture from ${card.sourceFile ?? "your file"} — part of this section`}
                    loading="lazy"
                  />
                ))}
              </div>
            )}
          </section>
        )}
        {isUpFlash && (
          <section className="panel answer">
            <h3>Answer — from {card.sourceFile ?? "your file"}</h3>
            <Html html={richText(card.back)} />
            {(card.imgBack?.length ?? 0) > 0 && (
              <div className="upl-imgs">
                {(card.imgBack ?? []).map((u, i) => (
                  <img
                    key={i}
                    src={u}
                    alt={`Picture from ${card.sourceFile ?? "your file"} — this card's answer`}
                    loading="lazy"
                  />
                ))}
              </div>
            )}
          </section>
        )}
        {card.kind === "theory" && (
          <section className="panel answer">
            <h3>Watch out — the trap PYQs set</h3>
            <Html html={theoryHTML(card.back)} />
          </section>
        )}
        {card.kind === "uncovered" && (
          <section className="panel answer">
            <h3>Answer status</h3>
            <div className="notverified">
              <b>Not verified.</b> {card.back} Treat this card as a pointer to revise the topic, not as a
              solved question.
            </div>
          </section>
        )}
        {card.kind === "pyq" && (
          <section className="panel answer">
            <h3>Answer &amp; explanation</h3>
            {card.ans && (
              <div className="ansletter">Answer <b>({card.ans})</b></div>
            )}
            <Html html={richText(card.back)} />
          </section>
        )}
      </>
    );
  }

  const manualButtons = (
    <div className="actions">
      <button className="btn shaky" type="button" onClick={() => manual("shaky")}>
        ↺ Still shaky — keep in the pile
      </button>
      <button className="btn got" type="button" onClick={() => manual("got")}>
        ✓ Got it — remove from the pile
      </button>
    </div>
  );

  return (
    <main>
      {props.designPref === "dashboard" && (
        <DashboardNav
          top
          label="Dashboard sections"
          items={[
            { key: "cover", label: "Overview", onClick: props.onCover },
            { key: "shaky", label: "Shaky Review", active: true },
          ]}
        />
      )}
      <section className="stage" aria-label="Shaky review">
        <div className="stagetop">
          <span className="sl">
            {pile === "today"
              ? "Shaky review · today's shaky cards, re-tested"
              : "Shaky review · every still-shaky card, re-tested"}
          </span>
          <span className="stagecounter">
            {queue.length && !done ? `${pos + 1} / ${queue.length}` : "–"}
          </span>
        </div>
        <div className="shaky-piles" role="group" aria-label="Which shaky pile to re-test">
          <button
            type="button"
            className={"shaky-pilebtn" + (pile === "today" ? " on" : "")}
            aria-pressed={pile === "today"}
            onClick={() => startRound("today")}
          >
            Today's pile · {todayCount}
          </button>
          <button
            type="button"
            className={"shaky-pilebtn" + (pile === "all" ? " on" : "")}
            aria-pressed={pile === "all"}
            onClick={() => startRound("all")}
          >
            All-time pile · {allCount}
          </button>
        </div>
        <div className="rq-tools">
          <button className="navbtn" type="button" onClick={props.onCover}>← Cover</button>
          <span className="shaky-status" role="status">
            {queue.length === 0
              ? pile === "today"
                ? "Today's pile is empty"
                : "The all-time pile is empty"
              : `✓ ${clearedCount} cleared · ↺ ${keptCards.length} still in the pile · ${queue.length - clearedCount - keptCards.length} to go`}
          </span>
          {props.designPref === "dashboard" ? (
            <FluidColorToggle
              value={props.fluidAccent}
              value2={props.fluidAccent2}
              recents={props.fluidRecents}
              onCommit={props.api.setFluidColor}
              onClear={() => props.api.setFluidColor("")}
              onPreview={props.api.previewFluidColor}
            />
          ) : (
            <ClassicSchemeToggle value={props.cschemePref} onChange={props.api.setCscheme} />
          )}
        </div>

        {queue.length === 0 && pile === "today" && allCount > 0 && (
          <div className="rq-empty">
            Nothing is shaky today — but {allCount} card{allCount === 1 ? " is" : "s are"} still
            marked shaky from earlier days (the cover's “Still-shaky cards to revise” count).
            Re-test them in the all-time pile: questions are re-attempted as they are, and
            theory and uploaded cards get a fresh PYQ-style question built from the card's own
            concept. Answer right and the card leaves the pile for good.
            <div className="actions" style={{ marginTop: 14 }}>
              <button className="btn primary" type="button" onClick={() => startRound("all")}>
                Re-test the {allCount} still-shaky card{allCount === 1 ? "" : "s"} →
              </button>
            </div>
          </div>
        )}

        {queue.length === 0 && pile === "today" && allCount === 0 && (
          <div className="rq-empty">
            No shaky cards today. Cards land here on the day you get them wrong or mark them
            “Still shaky” — in the Questions tab, the Theory tab or your uploaded cards. Work
            there first, then come back and clear the pile: questions are re-attempted as they
            are, and theory and uploaded cards are re-tested with a fresh PYQ-style question
            built from the card's own concept.
          </div>
        )}

        {queue.length === 0 && pile === "all" && (
          <div className="rq-empty">
            No cards are marked shaky at all — every card you've marked “Got it” or not yet
            touched stays out of this pile. Cards land here whenever you get one wrong or mark
            it “Still shaky”, on any day, and they stay until a re-test here clears them.
          </div>
        )}

        {done && (
          <>
            <div className="rq-explain">
              <h3>Round complete</h3>
              {keptCards.length === 0 ? (
                <p>
                  <b>Pile cleared ✓</b> — all {queue.length} of{" "}
                  {pile === "today" ? "today's" : "the all-time"} shaky cards were re-tested
                  and passed, so none of them is marked shaky any more.
                </p>
              ) : (
                <>
                  <p>
                    <b>{clearedCount} of {queue.length} cleared.</b> {keptCards.length}{" "}
                    card{keptCards.length === 1 ? " is" : "s are"} still marked shaky — they
                    stay in the pile for a later round:
                  </p>
                  <ul className="shaky-keptlist">
                    {keptCards.map((c) => (
                      <li key={c.id}>
                        <span>{cardLabel(c)}</span>
                        <span className="shaky-keptsubj">{c.subjName}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
            <div className="actions">
              {keptCards.length > 0 && (
                <button className="btn primary" type="button" onClick={() => startRound()}>
                  Review the remaining {keptCards.length} again
                </button>
              )}
              {pile === "today" && allCount > 0 && (
                <button className="btn primary" type="button" onClick={() => startRound("all")}>
                  Review all {allCount} still-shaky card{allCount === 1 ? "" : "s"} (all-time)
                </button>
              )}
              <button className="btn ghost" type="button" onClick={props.onCover}>
                Back to cover
              </button>
            </div>
          </>
        )}

        {!done && card && (
          <>
            <div className="rq-q">
              <div className="meta">
                <span className={badgeFor(card).cls}>{badgeFor(card).text}</span>
                <span className="subj">{card.subjName}</span>
                {(flow === "genmcq" || flow === "genrecall") && test && (
                  <span className="badge theory">Shaky test · {test.type}</span>
                )}
              </div>

              {flow === "pending" && (
                <div className="recall">Building a fresh test question from this card…</div>
              )}

              {/* ---- PYQ re-attempt, exactly as in the Questions tab ---- */}
              {flow === "attempt" && (
                <>
                  <Html className="front" html={stemHTML(card)} />
                  <Html html={questionFigureHTML(card)} />
                  {!checked && (
                    <div className="recall">
                      Re-attempt it: pick one of the four options, then check your answer.
                      A correct answer removes the card from the shaky pile; a wrong one
                      keeps it here for later.
                    </div>
                  )}
                  <div className="opts attempt" role="group" aria-label="Answer options">
                    {(card.options ?? []).map((o, i) => {
                      const cls =
                        "optbtn" +
                        (pick === i && !checked ? " sel" : "") +
                        (checked && i === correctIdx ? " right" : "") +
                        (checked && pick === i && i !== correctIdx ? " wrong" : "");
                      return (
                        <button
                          key={i}
                          type="button"
                          className={cls}
                          aria-pressed={pick === i}
                          disabled={checked}
                          onClick={() => setPick(i)}
                        >
                          <span className="optk">({"ABCD"[i]})</span>
                          <Html as="span" html={formatMath(o)} />
                          {checked && i === correctIdx && <span className="opttag">correct</span>}
                          {checked && pick === i && i !== correctIdx && (
                            <span className="opttag">your pick</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {checked && (
                    <div className={"attemptres " + (pick === correctIdx ? "ok" : "no")} role="status">
                      {pick === correctIdx ? (
                        <>
                          <b>✓ Correct — answer ({card.ans}).</b> That's +2 under ESE marking,
                          and the card is removed from the shaky pile.
                        </>
                      ) : (
                        <>
                          <b>
                            ✗ Not quite — you picked ({pick != null ? "ABCD"[pick] : "—"}); the
                            answer is ({card.ans}).
                          </b>{" "}
                          That's −0.66 under ESE marking, so the card stays in the shaky
                          pile for later. The theory and explanation below show why.
                        </>
                      )}
                    </div>
                  )}
                </>
              )}

              {/* ---- generated MCQ test (theory / uploaded cards) ---- */}
              {flow === "genmcq" && genMcq && (
                <>
                  {isTheoryLike && (
                    <Html className="front title" html={formatMath(card.title ?? "")} />
                  )}
                  <Html className="front" html={formatMath(genMcq.q)} />
                  {isUpFlash && (card.imgFront?.length ?? 0) > 0 && (
                    <div className="upl-imgs">
                      {(card.imgFront ?? []).map((u, i) => (
                        <img
                          key={i}
                          src={u}
                          alt={`Picture from ${card.sourceFile ?? "your file"} — part of this card's question`}
                          loading="lazy"
                        />
                      ))}
                    </div>
                  )}
                  {!checked && (
                    <div className="recall">
                      A fresh PYQ-style question on this card's concept, built from the notes
                      content on the card itself. Answer it right and the card leaves the
                      shaky pile; miss it and it stays for later.
                    </div>
                  )}
                  <div className="rq-opts" role="group" aria-label="Options">
                    {(genMcq.options ?? []).map((opt, i) => {
                      let cls = "rq-opt";
                      if (checked) {
                        if (opt === genMcq.correct) cls += " right";
                        else if (i === pick) cls += " wrong";
                      } else if (i === pick) cls += " picked";
                      return (
                        <button
                          key={i}
                          className={cls}
                          type="button"
                          disabled={checked}
                          onClick={() => setPick(i)}
                        >
                          <span className="optk">({"ABCD"[i]})</span>
                          <Html as="span" html={formatMath(opt)} />
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {/* ---- generated recall test (theory / uploaded cards) ---- */}
              {flow === "genrecall" && genRecall && (
                <>
                  {isTheoryLike && card.kind === "theory" && (
                    <Html className="front title" html={formatMath(card.title ?? "")} />
                  )}
                  <Html className="front" html={formatMath(genRecall.q)} />
                  {isUpFlash && (card.imgFront?.length ?? 0) > 0 && (
                    <div className="upl-imgs">
                      {(card.imgFront ?? []).map((u, i) => (
                        <img
                          key={i}
                          src={u}
                          alt={`Picture from ${card.sourceFile ?? "your file"} — part of this card's question`}
                          loading="lazy"
                        />
                      ))}
                    </div>
                  )}
                  <div className="recall">Say the key point out loud first — then reveal what the notes say.</div>
                </>
              )}

              {/* ---- pick-only (uncovered) and plain reveal flows ---- */}
              {(flow === "pick" || flow === "reveal") && (
                <>
                  {isTheoryLike ? (
                    <>
                      <Html className="front title" html={formatMath(card.title ?? "")} />
                      <div className="recall">
                        {card.kind === "uploaded"
                          ? `From your uploaded file — ${card.sourceFile ?? ""}. Recall what this section covers first — then reveal it.`
                          : "No test question could be built from this card's key data — recall the rules, formulas and code values for this subtopic first, then reveal the theory and mark the card honestly."}
                      </div>
                    </>
                  ) : (
                    <>
                      <Html className="front" html={stemHTML(card)} />
                      <Html html={questionFigureHTML(card)} />
                      {card.kind === "uncovered" && (
                        <div className="recall">
                          No verified answer exists for this question in the v3 set — work it
                          from the notes pointer below, then mark the card.
                        </div>
                      )}
                      {card.kind === "pyq" && (
                        <div className="recall">
                          The four options for this question weren't captured in the source
                          set, so it can't be re-attempted — say your answer out loud, then
                          reveal the theory and the answer.
                        </div>
                      )}
                      {flow === "pick" && !checked && (
                        <div className="recall">
                          Pick the option you think is right, then save your pick — there's no
                          verified answer to check against.
                        </div>
                      )}
                      {flow === "pick" && (
                        <div className="opts attempt" role="group" aria-label="Answer options">
                          {(card.options ?? []).map((o, i) => (
                            <button
                              key={i}
                              type="button"
                              className={"optbtn" + (pick === i ? " sel" : "")}
                              aria-pressed={pick === i}
                              disabled={checked}
                              onClick={() => setPick(i)}
                            >
                              <span className="optk">({"ABCD"[i]})</span>
                              <Html as="span" html={formatMath(o)} />
                            </button>
                          ))}
                        </div>
                      )}
                      {flow === "pick" && checked && (
                        <div className="attemptres pick" role="status">
                          <b>Your pick: ({pick != null ? "ABCD"[pick] : "—"}).</b> This card has
                          no verified answer, so there's no right or wrong here — work it
                          through from the notes pointer below, then mark the card.
                        </div>
                      )}
                    </>
                  )}
                  {card.kind === "uploaded" && (card.imgFront?.length ?? 0) > 0 && (
                    <div className="upl-imgs">
                      {(card.imgFront ?? []).map((u, i) => (
                        <img
                          key={i}
                          src={u}
                          alt={`Picture from ${card.sourceFile ?? "your file"} — part of this card's question`}
                          loading="lazy"
                        />
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* ---- generated MCQ verdict + the card's own content ---- */}
            {flow === "genmcq" && genMcq && checked && (
              <>
                <div className="rq-explain">
                  <h3>Answer &amp; theory</h3>
                  <div
                    className={"rq-verdict " + (genMcq.options?.[pick ?? -1] === genMcq.correct ? "ok" : "no")}
                    role="status"
                  >
                    {genMcq.options?.[pick ?? -1] === genMcq.correct ? (
                      <>
                        <b>
                          ✓ Correct — answer ({"ABCD"[(genMcq.options ?? []).indexOf(genMcq.correct ?? "")]}).
                        </b>{" "}
                        The card is removed from the shaky pile.
                      </>
                    ) : (
                      <>
                        <b>
                          ✗ Not quite — you picked ({pick != null ? "ABCD"[pick] : "—"}); the
                          answer is ({"ABCD"[(genMcq.options ?? []).indexOf(genMcq.correct ?? "")]}).
                        </b>{" "}
                        The card stays in the shaky pile for later — the theory below
                        covers the rule it tests.
                      </>
                    )}
                  </div>
                  <p>
                    <b>Answer:</b> <Html as="span" html={formatMath(genMcq.correct ?? "")} />
                  </p>
                  {genMcq.explain && (
                    <p><Html as="span" html={formatMath(genMcq.explain)} /></p>
                  )}
                  <div className="rq-cite">{genMcq.cite}</div>
                </div>
                {cardPanels()}
              </>
            )}

            {/* ---- generated recall reveal ---- */}
            {flow === "genrecall" && genRecall && revealed && (
              <>
                {card.kind === "theory" && (
                  <div className="rq-explain">
                    <h3>Answer &amp; explanation</h3>
                    <p>
                      <b>Answer:</b> <Html as="span" html={formatMath(genRecall.answer ?? "")} />
                    </p>
                    <div className="rq-cite">{genRecall.cite}</div>
                  </div>
                )}
                {cardPanels()}
                {card.kind === "uploaded" && <div className="rq-cite" style={{ marginTop: 10 }}>{genRecall.cite}</div>}
              </>
            )}

            {/* ---- reveal / pick flows: the card's panels once opened ---- */}
            {(flow === "reveal" && revealed) || (flow === "pick" && checked) ? cardPanels() : null}
            {flow === "attempt" && checked ? cardPanels() : null}

            {/* ---- actions ---- */}
            {flow === "attempt" && !checked && (
              <div className="actions">
                <button className="btn primary" type="button" disabled={pick == null} onClick={checkPyq}>
                  Attempt — check my answer&nbsp; <span aria-hidden="true">→</span>
                </button>
              </div>
            )}
            {flow === "attempt" && checked && (
              <div className="actions">
                <button className="btn primary" type="button" onClick={advance}>
                  {lastCard ? "Finish — see the round's results" : "Next card"}&nbsp; <span aria-hidden="true">→</span>
                </button>
              </div>
            )}
            {flow === "genmcq" && !checked && (
              <div className="actions">
                <button className="btn primary" type="button" disabled={pick == null} onClick={checkGen}>
                  Attempt — check my answer&nbsp; <span aria-hidden="true">→</span>
                </button>
              </div>
            )}
            {flow === "genmcq" && checked && (
              <div className="actions">
                <button className="btn primary" type="button" onClick={advance}>
                  {lastCard ? "Finish — see the round's results" : "Next card"}&nbsp; <span aria-hidden="true">→</span>
                </button>
              </div>
            )}
            {flow === "genrecall" && !revealed && (
              <div className="actions">
                <button className="btn primary" type="button" onClick={() => setRevealed(true)}>
                  Reveal answer
                </button>
              </div>
            )}
            {flow === "genrecall" && revealed && manualButtons}
            {flow === "pick" && !checked && (
              <div className="actions">
                <button
                  className="btn primary"
                  type="button"
                  disabled={pick == null}
                  onClick={() => setChecked(true)}
                >
                  Save my pick
                </button>
              </div>
            )}
            {flow === "pick" && checked && manualButtons}
            {flow === "reveal" && !revealed && (
              <div className="actions">
                <button className="btn primary" type="button" onClick={() => setRevealed(true)}>
                  {isTheoryLike ? "Show theory" : "Show theory & answer"}&nbsp; <span aria-hidden="true">→</span>
                </button>
              </div>
            )}
            {flow === "reveal" && revealed && manualButtons}
          </>
        )}

        <div className="stagefoot">
          <div className="rq-score" aria-label="Shaky review progress">
            <span className="ok">Cleared <b>{clearedCount}</b></span>
            <span>Still in the pile <b>{keptCards.length}</b></span>
            <span>In this pile <b>{queue.length}</b></span>
          </div>
        </div>
      </section>
    </main>
  );
}
