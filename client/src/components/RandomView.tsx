// Random Questions: PYQ-style MCQs and recall questions generated purely
// from the deck's own theory, formulas, data and IS codes (lib/randomq).
// Session score is this-visit state; all-time totals live on the server.

import { useRef, useState } from "react";
import { SUBJ_LIST, SUBJ_TOTALS, type Card } from "../lib/deck";
import { formatMath } from "../lib/mathfmt";
import { PYQ_CHAPTERS, rqExamQueue, rqGenerate } from "../lib/randomq";
import { netAccuracy, type ClassicSchemePref, type DesignPref, type PalettePref, type ProgressApi } from "../lib/progress";
import { CountUp, Html } from "../lib/ui";
import { FluidColorToggle } from "./FluidColorToggle";
import { ClassicSchemeToggle } from "./ClassicSchemeToggle";
import { DashboardNav } from "./DashboardBar";

interface RQ {
  kind: "mcq" | "recall";
  /** True for the fresh written bank (data/bankq.json): those questions
   *  use the Questions-tab attempt flow — pick, check, +2/−0.66 verdict,
   *  theory revealed, mark saved from the verdict. Generated questions
   *  keep the original reveal + self-mark flow. */
  bank?: boolean;
  /** True for the verified PYQ files (data/pyqq.json Hydrology,
   *  data/pyqi.json Irrigation Engineering, data/pyqh.json Highway
   *  Engineering, data/pyqb.json Building Materials & Construction,
   *  data/pyqs.json Structural Analysis):
   *  real exam questions from the user's supplied CSVs, attempted
   *  like bank questions, with the solution source linked. */
  pyq?: boolean;
  /** MSQ: more than one option is correct; the user toggles a set of
   *  picks and `correctSet` holds every correct option text. Marked
   *  with the ESE scheme extrapolated to multi-select (see checkMsq). */
  msq?: boolean;
  correctSet?: string[];
  /** Solution source URL for file questions. */
  link?: string;
  /** Question-type tag shown beside the type badge: "MCQ", "MSQ" or
   *  "Recall" for generated questions — for PYQ questions the file's
   *  own type: MCQ / MSQ in the Hydrology file, the category
   *  (Conceptual, Numerical, Factual, …) in the Irrigation, Highway,
   *  BMC and Structural Analysis files. */
  qtype?: string;
  /** Exam tag for real exam questions (the PYQ file): the exam name
   *  and session/year exactly as the file records them, e.g.
   *  "GATE CE" + "2026 (CE2, Q.43)". Absent for generated, fresh-bank
   *  and uploaded questions — those are not from any exam. */
  exam?: string;
  year?: string;
  type: string;
  subjName: string;
  q: string;
  options?: string[];
  correct?: string;
  answer?: string;
  explain: string;
  cite: string;
}

interface RandomViewProps {
  api: ProgressApi;
  designPref: DesignPref;
  palettePref: PalettePref;
  cschemePref: ClassicSchemePref;
  fluidAccent: string;
  fluidAccent2: string;
  fluidRecents: string[];
  rqSess: { a: number; c: number };
  uploadedCards: Card[];
  onCover: () => void;
}

export function RandomView(props: RandomViewProps) {
  const { api, rqSess } = props;
  const prog = api.prog;
  const [subj, setSubj] = useState("all");
  const [chapter, setChapter] = useState("all");
  const [cur, setCur] = useState<RQ | null>(null);
  const [picked, setPicked] = useState(-1);
  const [pickedSet, setPickedSet] = useState<number[]>([]);
  const [msqMarks, setMsqMarks] = useState<number | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [marked, setMarked] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [count, setCount] = useState(0);

  // ---- shuffle mode: instead of independent random draws (which can
  // repeat the same question straight away), a queue spanning the
  // whole pool for the current subject/chapter filters is built,
  // shuffled, and dealt one at a time. Once a question is attempted
  // (checked, or skipped as still shaky) it is moved to the very back
  // of the queue, so it cannot come round again until every other
  // question has been dealt; only when the queue is fully exhausted
  // is a fresh shuffled queue dealt. Turning shuffle off returns to
  // plain random draws, keeping the current question.
  // The queue itself is exam-first (rqExamQueue): verified PYQ file
  // questions — the real questions from the different exams — fill
  // it first, fresh-bank questions follow, and theory-card /
  // uploaded (Anki) card questions never enter a shuffled queue.
  const [shuffleOn, setShuffleOn] = useState(false);
  const [queueInfo, setQueueInfo] = useState<{ pos: number; total: number } | null>(null);
  const queueRef = useRef<RQ[]>([]);
  const qNextRef = useRef(0);
  const qFilterRef = useRef("");
  // Distinct questions dealt from the current queue — the "question N
  // of M" progress through the pool. A question moved to the back and
  // dealt again after exhaustion does not raise the count.
  const qServedRef = useRef<Set<RQ>>(new Set());

  function serve(q: RQ | null) {
    setCur(q);
    setPicked(-1);
    setPickedSet([]);
    setMsqMarks(null);
    setRevealed(false);
    setMarked(false);
    setSkipped(false);
    if (q) setCount((n) => n + 1);
  }

  function buildQueue(forSubj: string, forChapter: string) {
    // Exam-first queue (see rqExamQueue): the queue arrives already
    // shuffled within each pool, exam questions ahead of the
    // fresh-bank questions, so it is dealt in the order returned.
    // No size cap: the queue spans the whole pool for these filters,
    // so an attempted question moved to the back stays out of the
    // way until every other question has been dealt.
    const qs = rqExamQueue(forSubj, forChapter, Infinity) as RQ[];
    queueRef.current = qs;
    qFilterRef.current = forSubj + "|" + forChapter;
    qNextRef.current = 0;
    qServedRef.current = new Set();
    if (qs.length) {
      qNextRef.current = 1;
      qServedRef.current.add(qs[0] as RQ);
      setQueueInfo({ pos: 1, total: qs.length });
      serve(qs[0] ?? null);
    } else {
      setQueueInfo(null);
      serve(null);
    }
  }

  function generate(forSubj: string, forChapter: string) {
    if (shuffleOn) {
      const key = forSubj + "|" + forChapter;
      const next = queueRef.current[qNextRef.current];
      if (qFilterRef.current === key && next) {
        qNextRef.current += 1;
        qServedRef.current.add(next);
        setQueueInfo({ pos: qServedRef.current.size, total: queueRef.current.length });
        serve(next);
      } else {
        // First deal, a filter change, or the queue ran out: deal a
        // fresh shuffled queue for these filters.
        buildQueue(forSubj, forChapter);
      }
      return;
    }
    serve(rqGenerate(forSubj, props.uploadedCards, forChapter) as RQ | null);
  }

  /** Shuffle mode: an attempted question moves to the very back of
   *  the queue, behind every question not yet dealt, so it comes
   *  round again only once all the others are exhausted. The deal
   *  pointer steps back with it when the question sat ahead of it,
   *  so the next deal is still the question that followed it. */
  function moveAttemptedToBack(q: RQ) {
    if (!shuffleOn) return;
    const queue = queueRef.current;
    const i = queue.indexOf(q);
    if (i < 0) return;
    queue.splice(i, 1);
    queue.push(q);
    if (i < qNextRef.current) qNextRef.current -= 1;
  }

  function toggleShuffle() {
    if (shuffleOn) {
      setShuffleOn(false);
      queueRef.current = [];
      qNextRef.current = 0;
      qFilterRef.current = "";
      qServedRef.current = new Set();
      setQueueInfo(null);
    } else {
      setShuffleOn(true);
      buildQueue(subj, chapter);
    }
  }

  function mark(right: boolean) {
    if (marked || !cur) return;
    setMarked(true);
    api.recordRandom(right);
  }

  /** Fresh-bank attempt: checking the pick saves the mark from the
   *  verdict itself (right = got it, wrong = still shaky), exactly like
   *  the Questions tab, and opens the theory. */
  function checkBank() {
    if (!cur || marked || picked < 0 || !cur.options) return;
    setMarked(true);
    setRevealed(true);
    api.recordRandom(cur.options[picked] === cur.correct);
    moveAttemptedToBack(cur);
  }

  /** MSQ attempt: ESE marking extrapolated to multiple-select. The
   *  ESE single-answer scheme is +2 for a correct answer and −0.66 for
   *  a wrong one; carried over to a question with several correct
   *  options that becomes: the exact correct set scores +2; a
   *  selection containing any wrong option is a wrong answer, −0.66;
   *  a selection of only correct options that misses some earns
   *  proportional partial marks (+2 × picked-correct ÷ total-correct).
   *  Only the full +2 counts as "correct" in the session / all-time
   *  totals, exactly as a partially-correct ESE answer earns marks
   *  without being a correct answer. */
  function checkMsq() {
    if (!cur || marked || !cur.options || !cur.correctSet || pickedSet.length === 0) return;
    const sel = pickedSet.map((i) => cur.options?.[i] ?? "");
    const corr = cur.correctSet;
    let marks: number;
    if (sel.some((s) => !corr.includes(s))) marks = -0.66;
    else if (sel.length === corr.length) marks = 2;
    else marks = Math.round(((2 * sel.length) / corr.length) * 100) / 100;
    setMsqMarks(marks);
    setMarked(true);
    setRevealed(true);
    api.recordRandom(marks === 2);
    moveAttemptedToBack(cur);
  }

  /** Fresh-bank skip: Still shaky counts as not correct and opens the
   *  theory straight away. */
  function skipBank() {
    if (!cur || marked) return;
    setSkipped(true);
    setPicked(-1);
    setPickedSet([]);
    setMarked(true);
    setRevealed(true);
    api.recordRandom(false);
    moveAttemptedToBack(cur);
  }

  // All-time accuracy is NET under ESE marking (+2 / −0.66) — it
  // can go below 0% when wrong answers outweigh right ones.
  const allAccVal = netAccuracy(prog.rand.c, prog.rand.a);
  const allAcc = allAccVal != null ? allAccVal + "%" : "—";

  return (
    <main>
      {props.designPref === "dashboard" && (
        <DashboardNav
          top
          label="Dashboard sections"
          items={[
            { key: "cover", label: "Overview", onClick: props.onCover },
            { key: "random", label: "Random Questions", active: true },
          ]}
        />
      )}
      <section className="stage" aria-label="Random questions">
        <div className="stagetop">
          <span className="sl">Random questions · generated from your notes</span>
          <span className="stagecounter">{count ? "Q" + count : "–"}</span>
        </div>
        <div className="rq-tools">
          <label htmlFor="rqSubj" className="ask-sr">Subject for generated questions</label>
          <select
            id="rqSubj"
            value={subj}
            onChange={(e) => { setSubj(e.target.value); setChapter("all"); generate(e.target.value, "all"); }}
          >
            <option value="all">All subjects</option>
            {SUBJ_LIST.map((k) => (
              <option key={k} value={k}>{SUBJ_TOTALS[k]?.name ?? k}</option>
            ))}
            {props.uploadedCards.length > 0 && (
              <option value="Uploaded">Uploaded — your files</option>
            )}
          </select>
          <label htmlFor="rqChapter" className="ask-sr">Chapter — verified PYQ files</label>
          <select
            id="rqChapter"
            value={chapter}
            onChange={(e) => { setChapter(e.target.value); generate(subj, e.target.value); }}
          >
            <option value="all">All chapters</option>
            {PYQ_CHAPTERS.map((c) => (
              <option key={c.key} value={c.key}>{c.subjName} · {c.chapter}</option>
            ))}
          </select>
          <button className="btn primary" type="button" onClick={() => generate(subj, chapter)}>
            {shuffleOn ? "Next in shuffled queue" : "Generate new question"}
          </button>
          <span className="shufflewrap">
            <button
              className="shufflebtn"
              type="button"
              aria-pressed={shuffleOn}
              title="Deal questions as a shuffled set with no repeats"
              onClick={toggleShuffle}
            >
              ⇄ Shuffle
            </button>
            {shuffleOn && (
              <button
                className="shufflebtn"
                type="button"
                title="Deal a new shuffled queue"
                onClick={() => buildQueue(subj, chapter)}
              >
                ↻ Re-shuffle
              </button>
            )}
          </span>
          <button className="navbtn" type="button" onClick={props.onCover}>← Cover</button>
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
          {shuffleOn && queueInfo && (
            <span className="rq-shuffleinfo" role="status">
              Shuffled queue · question {queueInfo.pos} of {queueInfo.total} — exam questions from
              the verified PYQ files first, fresh-bank questions after; no theory-card or
              uploaded-card questions. Once you attempt a question it moves to the back of the
              queue and won't come round again until every other question has been dealt.
            </span>
          )}
        </div>

        <div>
          {!cur && (
            <div className="rq-empty">
              {count === 0
                ? "Tap “Generate new question” — questions are built from the notes content already in this deck: theory key points, formulas, data values and IS codes, each with its answer and source. Alongside them sits a bank of fresh PYQ-style questions written for this deck in the pattern of the previous-year papers and the Made Easy tests (aptitude included) — new questions, not copies of any paper or test. Bank questions are attempted like the Questions tab: pick an option, check it for +2 / −0.66, and the theory opens. The Chapter dropdown filters to the verified PYQ files you added — 200 Hydrology questions, 200 Irrigation Engineering questions, 200 Highway Engineering questions, 200 Building Materials & Construction questions and 200 Structural Analysis questions (real SSC JE / state JE / GATE questions with checked answers and solutions) — pick a chapter to practise only that chapter, including the Hydrology file's MSQ questions, which are marked on the ESE scheme extended to multiple-select. Turn Shuffle on and the queue dealt covers the whole pool for your filter, exam-first: verified PYQ file questions fill it first, fresh-bank questions follow, and theory-card and uploaded-card questions stay out — and a question you attempt moves to the back of the queue, so it doesn't come round again until every other question has been dealt."
                : shuffleOn
                  ? "No exam or fresh-bank questions for this filter to deal into a shuffled queue — the verified PYQ files cover Hydrology, Irrigation Engineering, Highway Engineering, Building Materials & Construction and Structural Analysis. Try “All subjects”, one of those five subjects, or turn Shuffle off for the full mix."
                  : "No question could be built for this subject from the notes content in the deck. Try “All subjects”."}
            </div>
          )}
          {cur && (
            <>
              <div className="rq-q">
                <div className="meta">
                  <span className="badge theory">{cur.type}</span>
                  {cur.qtype && <span className="badge qtype">{cur.qtype}</span>}
                  {cur.exam && (
                    <span className="badge exam">
                      {cur.exam}
                      {cur.year ? ` · ${cur.year}` : ""}
                    </span>
                  )}
                  <span className="subj">{cur.subjName}</span>
                </div>
                <Html className="front" html={formatMath(cur.q)} />
                {cur.kind === "mcq" && cur.options && (
                  <div className="rq-opts" role="group" aria-label="Options">
                    {cur.options.map((opt, i) => {
                      const isCorrectOpt = cur.msq
                        ? (cur.correctSet ?? []).includes(opt)
                        : opt === cur.correct;
                      const isPicked = cur.msq ? pickedSet.includes(i) : i === picked;
                      let cls = "rq-opt";
                      if (revealed) {
                        if (isCorrectOpt) cls += " right";
                        else if (isPicked) cls += " wrong";
                      } else if (isPicked) cls += " picked";
                      return (
                        <button
                          key={i}
                          className={cls}
                          type="button"
                          disabled={revealed}
                          aria-pressed={cur.msq ? isPicked : undefined}
                          onClick={() => {
                            if (cur.msq) {
                              setPickedSet((s) =>
                                s.includes(i) ? s.filter((x) => x !== i) : [...s, i],
                              );
                            } else {
                              setPicked(i);
                            }
                          }}
                        >
                          {cur.msq && (
                            <span className={"msqbox" + (isPicked ? " on" : "")} aria-hidden="true">
                              {isPicked ? "✓" : ""}
                            </span>
                          )}
                          <span className="optk">({"ABCD"[i]})</span>
                          <Html as="span" html={formatMath(opt)} />
                        </button>
                      );
                    })}
                  </div>
                )}
                {cur.msq && !revealed && (
                  <p className="rq-msq-hint">
                    MSQ — select every correct option, then check. ESE marking extended to
                    multiple-select: the exact correct set scores +2 · only-correct picks that
                    miss some earn proportional partial marks · any wrong option in your
                    selection scores −0.66.
                  </p>
                )}
                {cur.kind === "recall" && (
                  <div className="recall">Say the key point out loud first — then reveal what the notes say.</div>
                )}
              </div>

              {!revealed && cur.bank && (
                <div className="actions">
                  <button
                    className="btn primary"
                    type="button"
                    disabled={cur.msq ? pickedSet.length === 0 : picked < 0}
                    onClick={cur.msq ? checkMsq : checkBank}
                  >
                    Attempt — check my answer&nbsp; <span aria-hidden="true">→</span>
                  </button>
                  <button className="btn shaky" type="button" onClick={skipBank}>
                    ↺ Still shaky — show the theory
                  </button>
                </div>
              )}
              {!revealed && !cur.bank && (
                <div className="actions">
                  <button className="btn primary" type="button" onClick={() => setRevealed(true)}>
                    Reveal answer
                  </button>
                </div>
              )}
              {revealed && (
                <>
                  <div className="rq-explain">
                    <h3>{cur.pyq ? "Answer & solution" : cur.bank ? "Answer & theory" : "Answer & explanation"}</h3>
                    {cur.bank && cur.msq && cur.options && cur.correctSet && (
                      skipped ? (
                        <div className="rq-verdict no" role="status">
                          <b>Still shaky — counted as not correct.</b> That's −0.66 under ESE
                          marking. The correct options are (
                          {cur.correctSet
                            .map((t) => "ABCD"[cur.options?.indexOf(t) ?? -1] ?? "?")
                            .join(") and (")}
                          ) — the solution below covers the rule it tests.
                        </div>
                      ) : (
                        <div
                          className={"rq-verdict " + (msqMarks === 2 ? "ok" : "no")}
                          role="status"
                        >
                          {msqMarks === 2 ? (
                            <>
                              <b>
                                ✓ Exact set — answers (
                                {cur.correctSet
                                  .map((t) => "ABCD"[cur.options?.indexOf(t) ?? -1] ?? "?")
                                  .join(") and (")}
                                ).
                              </b>{" "}
                              That's +2 under ESE marking. Now read the solution below.
                            </>
                          ) : msqMarks === -0.66 ? (
                            <>
                              <b>
                                ✗ Your selection included a wrong option — the correct options
                                are (
                                {cur.correctSet
                                  .map((t) => "ABCD"[cur.options?.indexOf(t) ?? -1] ?? "?")
                                  .join(") and (")}
                                ).
                              </b>{" "}
                              That's −0.66 under the ESE scheme extended to MSQ: any wrong
                              pick makes the answer wrong. The solution below shows why.
                            </>
                          ) : (
                            <>
                              <b>
                                ◐ Partially correct — you picked {pickedSet.length} of the{" "}
                                {cur.correctSet.length} correct options and no wrong ones: +
                                {(msqMarks ?? 0).toFixed(2)} marks.
                              </b>{" "}
                              ESE marking extended to MSQ gives proportional partial marks
                              (+2 × correct picks ÷ correct options); only the exact set
                              counts as correct in your totals. The full answer is below.
                            </>
                          )}
                        </div>
                      )
                    )}
                    {cur.bank && !cur.msq && cur.options && (
                      skipped ? (
                        <div className="rq-verdict no" role="status">
                          <b>Still shaky — counted as not correct.</b> That's −0.66 under ESE
                          marking. The answer is ({"ABCD"[cur.options.indexOf(cur.correct ?? "")]}) —
                          the theory below covers the rule it tests.
                        </div>
                      ) : (
                        <div
                          className={"rq-verdict " + (cur.options[picked] === cur.correct ? "ok" : "no")}
                          role="status"
                        >
                          {cur.options[picked] === cur.correct ? (
                            <>
                              <b>✓ Correct — answer ({"ABCD"[cur.options.indexOf(cur.correct ?? "")]}).</b>{" "}
                              That's +2 under ESE marking. Now read the theory below.
                            </>
                          ) : (
                            <>
                              <b>
                                ✗ Not quite — you picked ({"ABCD"[picked] ?? "—"}); the answer is
                                ({"ABCD"[cur.options.indexOf(cur.correct ?? "")]}).
                              </b>{" "}
                              That's −0.66 under ESE marking. The theory below shows why.
                            </>
                          )}
                        </div>
                      )
                    )}
                    {!cur.bank && cur.kind === "mcq" && picked >= 0 && cur.options && (
                      <div className={"rq-verdict " + (cur.options[picked] === cur.correct ? "ok" : "no")}>
                        {cur.options[picked] === cur.correct ? "✓ Your pick was right" : "✗ Your pick was not the answer"}
                      </div>
                    )}
                    <p>
                      <b>Answer:</b>{" "}
                      {cur.msq && cur.correctSet ? (
                        <span>
                          ({cur.options
                            ? cur.correctSet
                                .map((t) => "ABCD"[cur.options?.indexOf(t) ?? -1] ?? "?")
                                .join(", ")
                            : ""}
                          ) — {cur.correctSet.join(" · ")}
                        </span>
                      ) : (
                        <Html as="span" html={formatMath(cur.kind === "mcq" ? (cur.correct ?? "") : (cur.answer ?? ""))} />
                      )}
                    </p>
                    {cur.explain && (
                      <p><Html as="span" html={formatMath(cur.explain)} /></p>
                    )}
                    <div className="rq-cite">
                      {cur.cite}
                      {cur.link && (
                        <>
                          {" "}·{" "}
                          <a href={cur.link} target="_blank" rel="noreferrer">
                            Solution source ↗
                          </a>
                        </>
                      )}
                    </div>
                  </div>
                  {!marked ? (
                    <div className="actions">
                      <button className="btn shaky" type="button" onClick={() => mark(false)}>✗ I got it wrong</button>
                      <button className="btn got" type="button" onClick={() => mark(true)}>✓ I got it right</button>
                    </div>
                  ) : (
                    <div className="actions">
                      <button className="btn primary" type="button" onClick={() => generate(subj, chapter)}>Next question →</button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>

        <div className="stagefoot">
          <div className="rq-score" aria-label="Random question score">
            <span className="ok">Session <b>{rqSess.c} / {rqSess.a}</b></span>
            <span>All time <b>{prog.rand.c} / {prog.rand.a}</b></span>
            <span>Net accuracy <b>{allAcc}</b></span>
          </div>
          <div className="scorewrap">
            <span className="scorelab">Correct</span>
            <span className="scorenum"><CountUp target={rqSess.c} duration={450} /></span>
          </div>
        </div>
      </section>
    </main>
  );
}
