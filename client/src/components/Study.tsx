// Study screens in the cover's light bento design: mist hero card, white
// study stage, white session summary. Ported from the previous build's
// study view, with marks and theory reads going to the server via
// props.api instead of localStorage.

import { useEffect, useMemo, useRef, useState } from "react";
import {
CARD_BY_ID,
SUBJ_NAMES,
SUBJ_ORDER,
shuffled,
type Card,
} from "../lib/deck";
import {
formatMath,
splitSubtopic,
stemHTML,
stemText,
theoryHTML,
richText,
} from "../lib/mathfmt";
import { figuresHTML, keyDataHTML, questionFigureHTML } from "../lib/cardSections";
import { notesHTML } from "../lib/fullnotes";
import { computePlanModel, ROTATION } from "../lib/dayplan";
import { netAccuracyOr0, NET_ACCURACY_FLOOR, type ClassicSchemePref, type DesignPref, type Mark, type PalettePref, type ProgressApi, type SessionState } from "../lib/progress";
import type { CurrentCardContext } from "../lib/agent";
import { CountUp, Html, REDUCED_MOTION, fmtTime } from "../lib/ui";
import { DashboardNav } from "./DashboardBar";

export type StudyCommand =
  | { kind: "preset"; preset: string }
  | { kind: "card"; id: number }
  | { kind: "browse" }
  /** Open Browse with a deck preset already applied (the dashboard
   *  grid's "Where your cards sit" rows: theory / pyq / uncovered /
   *  uploaded). */
  | { kind: "browsePreset"; preset: string }
  /** An explicit ordered set of cards (the daywise planner's day set:
   *  that day's theory cards first, then its questions). */
  | { kind: "set"; ids: number[]; label: string };

interface StudyProps {
  api: ProgressApi;
  designPref: DesignPref;
  palettePref: PalettePref;
  cschemePref: ClassicSchemePref;
  session: SessionState;
  active: boolean;
  command: { cmd: StudyCommand; nonce: number } | null;
  /** Core deck plus the user's uploaded cards (uploaded ids are 100000+). */
  cards: Card[];
  onCover: () => void;
  onAsk: (prefill: string, card?: CurrentCardContext) => void;
  onUpload: () => void;
  onSeen: (cardId: number) => void;
  onResetSession: () => void;
}

interface Filters {
  deck: string;
  subj: string;
  year: string;
  query: string;
  shuffle: boolean;
  seed: number;
}

/** A fresh shuffle seed, so every Shuffle / Re-shuffle press deals a
 *  genuinely new random order instead of stepping a counter (2, 3, 4…)
 *  through the same predictable permutations. Capped at 1e6 so the LCG
 *  in `shuffled` stays inside safe-integer range. */
function freshSeed(): number {
  return 1 + Math.floor(Math.random() * 1_000_000);
}

function buildList(f: Filters, cards: Card[]): Card[] {
  const q = f.query.trim().toLowerCase();
  const list = cards.filter((c) => {
    if (f.deck === "uploaded") {
      if (c.kind !== "uploaded") return false;
    } else if (f.deck !== "all" && c.kind !== f.deck) return false;
    if (f.subj !== "all" && c.subj !== f.subj) return false;
    if (f.year !== "all" && c.year != null && String(c.year) !== f.year) return false;
    if (f.year !== "all" && c.year == null && f.deck === "pyq") return false;
    if (q) {
      const hay = ((c.stem || c.title || "") + " " + c.theory + " " + c.back + " " + c.subjName + " " + (c.sourceFile ?? "")).toLowerCase();
      if (hay.indexOf(q) === -1) return false;
    }
    return true;
  });
  return f.shuffle ? shuffled(list, f.seed) : list;
}

/** Stable unseen-first partition: every card whose id is in `back`
 *  keeps its relative order but moves behind all the cards that are
 *  not in `back`. Used to put unseen cards at the front of Browse,
 *  the Theory/study list and a shuffle deal, with the cards already
 *  attempted or read at the end. */
function unseenFirst(list: Card[], back: ReadonlySet<number>): Card[] {
  if (back.size === 0) return list;
  let any = false;
  for (const c of list) {
    if (back.has(c.id)) { any = true; break; }
  }
  if (!any) return list;
  const front: Card[] = [];
  const tail: Card[] = [];
  for (const c of list) (back.has(c.id) ? tail : front).push(c);
  return [...front, ...tail];
}

/** Question cards — the cards that get attempted (a checked pick, a
 *  Still-shaky skip, or a manual Got it / Still shaky on the cards
 *  that cannot be attempted). Theory cards and uploaded theory
 *  sections are read, not attempted. */
function isQuestionCard(c: Card): boolean {
  return (
    c.kind === "pyq" ||
    c.kind === "uncovered" ||
    (c.kind === "uploaded" && c.uplKind !== "theory")
  );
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

export function Study(props: StudyProps) {
  const { api, session } = props;
  const prog = api.prog;
  const [mode, setMode] = useState<"study" | "browse">("study");
  const [filters, setFilters] = useState<Filters>({
    deck: "all", subj: "all", year: "all", query: "", shuffle: false, seed: 1,
  });
  const [searchInput, setSearchInput] = useState("");
  const [activeChip, setActiveChip] = useState("all");
  const [idx, setIdx] = useState(0);
  const [stage, setStage] = useState(0);
  const [browseShown, setBrowseShown] = useState(150);
  const [elapsed, setElapsed] = useState(0);
  const [paused, setPaused] = useState(false);
  const [showPop, setShowPop] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [pendingFocus, setPendingFocus] = useState<{ id: number; stage: number } | null>(null);
  const [keepId, setKeepId] = useState<number | null>(null);
  // The shuffle deal's back set: the cards already attempted or read
  // (the all-time worked set — see workedSet below) at the moment the
  // current shuffle was dealt — a Shuffle / Re-shuffle press, or a
  // filter / preset / search change while shuffle is on. While
  // shuffle is on, the deal is the shuffled deck reordered
  // unseen-first: unseen cards in random order at the front, these
  // cards at the end (user request 2026-11-23 — attempted cards are
  // no longer left out of the deal, they come last). The snapshot is
  // taken at deal time, so a card attempted mid-deal keeps its place
  // in the current order (its theory and explanation remain open to
  // read) and moves to the back of the next deal. In study mode the
  // Questions rule still applies on top of the deal: question cards
  // attempted today are hidden for the rest of the day (qSkip), so
  // there the deal's back group is the attempted/read theory cards.
  const [dealBack, setDealBack] = useState<ReadonlySet<number>>(new Set());
  // The Questions list's rest-of-day skip set (user request
  // 2026-11-22: "in question do not show the attempted cards again
  // for the rest of the day"): question cards attempted today that
  // the study list leaves out — PYQ and Uncovered questions and
  // uploaded question cards (theory cards are read, not attempted,
  // and keep their flow). It is snapshotted from today's marks when
  // the view becomes active and whenever the study list is
  // (re)built — a preset, filter, search or set change — so
  // questions attempted earlier today never appear at all; and
  // go() / markCard() add the card being left behind the moment the
  // user moves on from an attempted question, so it cannot come
  // round again that day. The card on screen is never in the set
  // while it is on screen, so its theory and explanation stay
  // readable after the attempt. Browse keeps the full list (it is
  // the index of the deck, marks and all); tapping an attempted
  // question there re-opens it once, and it drops out again when
  // the user moves on. Tomorrow's todayMarks are empty, so every
  // question is back.
  const [qSkip, setQSkip] = useState<ReadonlySet<number>>(new Set());
  // The unseen-first back set for Browse and the Theory/study list
  // (user request 2026-11-23: "if the question / theory card is
  // attempted it moves to the last when it is accessed again and
  // unseen cards are move upto the front"): the cards already worked
  // — any all-time mark, or a theory card already read — snapshotted
  // by snapshotQSkip at the same moments qSkip is (view activation,
  // preset / filter / search / set rebuilds, mode switches), so a
  // list never reorders under the user's finger mid-session: a card
  // worked during a visit sinks to the end the next time the list is
  // accessed. The card on screen is kept out of the snapshot, so
  // re-accessing a list never moves the card being read.
  const [backSet, setBackSet] = useState<ReadonlySet<number>>(new Set());
  // An explicit ordered card set from the cover's daywise planner. While
  // set, the study list is exactly these cards in this order; any filter,
  // preset, search or shuffle change clears it back to the filtered deck.
  const [setIds, setSetIds] = useState<number[] | null>(null);
  const [setLabel, setSetLabel] = useState("");
  // MCQ attempt on question cards that carry their four options: the
  // picked option index and whether the attempt has been checked.
  // `skipped` marks an attempt the user passed on via the Still shaky
  // button beside the attempt controls — it counts as not correct,
  // same as a wrong pick, and the card joins the revision pile.
  const [pick, setPick] = useState<number | null>(null);
  const [checked, setChecked] = useState(false);
  const [skipped, setSkipped] = useState(false);
  // Self-tagging: the subject editor on a question card. `tagSel` is
  // the subject key currently chosen in the editor's dropdown.
  const [tagOpen, setTagOpen] = useState(false);
  const [tagSel, setTagSel] = useState("");
  const stageRef = useRef<HTMLElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const popTimer = useRef<number>(0);

  const baseList = useMemo(() => {
    if (setIds) {
      const byId = new Map(props.cards.map((c) => [c.id, c]));
      return setIds.map((id) => byId.get(id)).filter((c): c is Card => !!c);
    }
    const built = buildList(filters, props.cards);
    if (!filters.shuffle || dealBack.size === 0) return built;
    return unseenFirst(built, dealBack);
  }, [setIds, filters, props.cards, dealBack]);
  // The list the study stage (and the header counters) work from.
  // Browse shows the full base list reordered unseen-first (backSet:
  // cards already attempted or read sit at the end). In study mode,
  // questions attempted today (qSkip) are left out for the rest of
  // the day — that Questions hiding is unchanged — and what remains
  // is likewise reordered unseen-first, so the Theory list (and any
  // mixed list) puts unseen cards first and attempted/read cards
  // last. A shuffle deal arrives already reordered by dealBack, and
  // the explicit planner set always keeps its own order (theory
  // first, then questions) — only the Questions hiding applies to it.
  const list = useMemo(() => {
    if (setIds) {
      return mode === "browse" || qSkip.size === 0
        ? baseList
        : baseList.filter((c) => !(isQuestionCard(c) && qSkip.has(c.id)));
    }
    if (mode === "browse") return unseenFirst(baseList, backSet);
    const visible =
      qSkip.size === 0
        ? baseList
        : baseList.filter((c) => !(isQuestionCard(c) && qSkip.has(c.id)));
    return filters.shuffle ? visible : unseenFirst(visible, backSet);
  }, [baseList, mode, qSkip, backSet, setIds, filters.shuffle]);
  const safeIdx = Math.min(idx, Math.max(0, list.length - 1));
  const card = list[safeIdx] ?? null;

  // A fresh card starts a fresh attempt.
  const cardId = card?.id ?? null;
  useEffect(() => {
    setPick(null);
    setChecked(false);
    setSkipped(false);
    setTagOpen(false);
  }, [cardId]);

  // The tabs show today's layer only: marks given today (this visit's
  // session marks first, then the server's per-day marks). Yesterday's
  // marks stay on the cover and in the planner as all-time progress,
  // but every card here starts the day fresh / unattempted.
  const getMark = (id: number): Mark | null =>
    session.marks[id] ?? (prog.todayMarks[String(id)] as Mark | undefined) ?? null;

  // The ids of the cards attempted today — the same today layer
  // getMark reads: this visit's session marks over the server's
  // per-day marks. Snapshotted into the shuffle deal's skip set
  // (dealBack) whenever a shuffle is dealt.
  const attemptedTodaySet = (): Set<number> => {
    const s = new Set<number>();
    for (const k of Object.keys(prog.todayMarks)) s.add(Number(k));
    for (const k of Object.keys(session.marks)) s.add(Number(k));
    return s;
  };

  // The ids of every card worked so far, all-time: a card with a
  // saved mark (this visit's session marks included — App's markCard
  // writes them into the same cache) or a theory card whose theory
  // has been read. This is the "attempted" set the unseen-first
  // ordering (Browse, Theory, shuffle deals) sends to the back.
  const workedSet = (): Set<number> => {
    const s = new Set<number>();
    for (const k of Object.keys(prog.marks)) s.add(Number(k));
    for (const id of prog.theoryRead) s.add(id);
    for (const k of Object.keys(session.marks)) s.add(Number(k));
    return s;
  };

  // Snapshot today's attempted question cards into the Questions
  // list's rest-of-day skip set, and the all-time worked set into
  // the unseen-first back set. `exceptId` keeps one card out of both
  // sets — the doubt assistant / Browse opening a specific card on
  // purpose, or the card currently on screen.
  const snapshotQSkip = (exceptId?: number) => {
    const att = attemptedTodaySet();
    const s = new Set<number>();
    for (const c of props.cards) {
      if (isQuestionCard(c) && att.has(c.id) && c.id !== exceptId) s.add(c.id);
    }
    setQSkip(s);
    const w = workedSet();
    if (exceptId != null) w.delete(exceptId);
    setBackSet(w);
  };

  // The skip applies from the first card shown: whenever the Study
  // view becomes active (it is mounted hidden from the cover), take
  // a fresh snapshot of today's attempted questions — the card on
  // screen, if any, is kept so returning here never yanks it away.
  const wasActiveRef = useRef(false);
  useEffect(() => {
    if (props.active && !wasActiveRef.current) snapshotQSkip(card?.id);
    wasActiveRef.current = props.active;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.active]);

  // ---- session timer
  useEffect(() => {
    const iv = setInterval(() => {
      if (!paused) setElapsed((e) => e + 1);
    }, 1000);
    return () => clearInterval(iv);
  }, [paused]);

  // ---- debounced search
  useEffect(() => {
    const t = setTimeout(() => {
      if (filters.query !== searchInput) {
        setSetIds(null);
        snapshotQSkip();
        if (filters.shuffle) setDealBack(workedSet());
        setFilters((f) => ({ ...f, query: searchInput }));
        setActiveChip("");
        setIdx(0);
        setStage(0);
        setBrowseShown(150);
      }
    }, 180);
    return () => clearTimeout(t);
  }, [searchInput, filters.query]);

  // ---- commands from the cover / doubt assistant
  const lastNonce = useRef(0);
  useEffect(() => {
    const c = props.command;
    if (!c || c.nonce === lastNonce.current) return;
    lastNonce.current = c.nonce;
    const cmd = c.cmd;
    if (cmd.kind === "preset") {
      applyPreset(cmd.preset);
    } else if (cmd.kind === "set") {
      setActiveChip("");
      setSearchInput("");
      snapshotQSkip();
      setSetIds(cmd.ids);
      setSetLabel(cmd.label);
      setFilters({ deck: "all", subj: "all", year: "all", query: "", shuffle: false, seed: 1 });
      setMode("study");
      setIdx(0);
      setStage(0);
      window.scrollTo({ top: 0 });
    } else if (cmd.kind === "browse") {
      setSetIds(null);
      setMode("browse");
      setTimeout(() => searchRef.current?.focus({ preventScroll: true }), 60);
    } else if (cmd.kind === "browsePreset") {
      // applyPreset lands in study mode; Browse is the destination.
      applyPreset(cmd.preset);
      setMode("browse");
    } else if (cmd.kind === "card") {
      const target = props.cards.find((x) => x.id === cmd.id);
      if (!target) return;
      // Opened on purpose (doubt assistant / cover): today's other
      // attempted questions stay out, this one is shown.
      snapshotQSkip(target.id);
      setSetIds(null);
      setActiveChip("");
      setSearchInput("");
      setFilters({ deck: "all", subj: "all", year: "all", query: "", shuffle: false, seed: 1 });
      setMode("study");
      const theoryLike = target.kind === "theory" || (target.kind === "uploaded" && target.uplKind === "theory");
      setPendingFocus({ id: target.id, stage: theoryLike ? 1 : 0 });
      if (theoryLike) api.noteTheoryRead(target.id);
      window.scrollTo({ top: 0 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.command]);

  useEffect(() => {
    if (!pendingFocus) return;
    const i = list.findIndex((c) => c.id === pendingFocus.id);
    if (i >= 0) {
      setIdx(i);
      setStage(pendingFocus.stage);
      setPendingFocus(null);
    }
  }, [list, pendingFocus]);

  useEffect(() => {
    if (keepId == null) return;
    const i = list.findIndex((c) => c.id === keepId);
    if (i >= 0) setIdx(i);
    setKeepId(null);
  }, [list, keepId]);

  function applyPreset(name: string) {
    setSetIds(null);
    snapshotQSkip();
    if (filters.shuffle) setDealBack(workedSet());
    setActiveChip(name);
    setSearchInput("");
    setFilters((f) => {
      const nf = { ...f, query: "", year: "all" };
      if (name === "cpm") { nf.deck = "all"; nf.subj = "CPM"; }
      if (name.startsWith("subj:")) { nf.deck = "all"; nf.subj = name.slice("subj:".length); }
      if (name.startsWith("theory-subj:")) { nf.deck = "theory"; nf.subj = name.slice("theory-subj:".length); }
      if (name.startsWith("pyq-subj:")) { nf.deck = "pyq"; nf.subj = name.slice("pyq-subj:".length); }
      if (name === "all") { nf.deck = "all"; nf.subj = "all"; }
      if (name === "pyq") { nf.deck = "pyq"; nf.subj = "all"; }
      if (name === "theory") { nf.deck = "theory"; nf.subj = "all"; }
      if (name === "uncovered") { nf.deck = "uncovered"; nf.subj = "all"; }
      if (name === "uploaded") { nf.deck = "uploaded"; nf.subj = "all"; }
      return nf;
    });
    setIdx(0);
    setStage(0);
    setMode("study");
    window.scrollTo({ top: 0 });
  }

  function filterChange(patch: Partial<Filters>) {
    setSetIds(null);
    snapshotQSkip();
    if (filters.shuffle) setDealBack(workedSet());
    setActiveChip("");
    setFilters((f) => ({ ...f, ...patch }));
    setIdx(0);
    setStage(0);
    setBrowseShown(150);
  }

  function scrollToStage() {
    stageRef.current?.scrollIntoView({ behavior: REDUCED_MOTION ? "auto" : "smooth", block: "start" });
  }

  function setStageN(n: number) {
    if (!card) return;
    setStage(n);
    if (n >= 2 || (card.kind === "uploaded" && n >= 1)) props.onSeen(card.id);
    const theoryLike = card.kind === "theory" || (card.kind === "uploaded" && card.uplKind === "theory");
    if (theoryLike && n >= 1) api.noteTheoryRead(card.id);
  }

  function go(delta: number) {
    const n = safeIdx + delta;
    if (n < 0 || n >= list.length) return;
    // Leaving a question that was attempted today: it drops out of
    // the list for the rest of the day, so the target card's index
    // shifts — moving forward, the next card slides into the current
    // slot; moving back, indices before the dropped card are unmoved.
    if (card && isQuestionCard(card) && mode === "study" && getMark(card.id) && !qSkip.has(card.id)) {
      setQSkip((prev) => new Set(prev).add(card.id));
      setIdx(delta > 0 ? safeIdx : n);
    } else {
      setIdx(n);
    }
    setStage(0);
    window.scrollTo({ top: 0, behavior: REDUCED_MOTION ? "auto" : "smooth" });
  }

  function markCard(kind: Mark) {
    if (!card) return;
    api.markCard(card, kind);
    if (!REDUCED_MOTION) {
      if (kind === "got") {
        setShowPop(true);
        window.clearTimeout(popTimer.current);
        popTimer.current = window.setTimeout(() => setShowPop(false), 720);
      } else {
        setShaking(true);
        window.setTimeout(() => setShaking(false), 470);
      }
    }
    if (isQuestionCard(card)) {
      // A manually marked question (Uncovered and uploaded question
      // cards, which are marked by hand rather than attempted) counts
      // as attempted today: it
      // drops out of the Questions list for the rest of the day and
      // the next card slides into its place.
      setQSkip((prev) => new Set(prev).add(card.id));
      setStage(0);
    } else if (safeIdx < list.length - 1) {
      setIdx(safeIdx + 1);
      setStage(0);
    }
    window.scrollTo({ top: 0, behavior: REDUCED_MOTION ? "auto" : "smooth" });
  }

  // ---- keyboard shortcuts (same keys as the previous build)
  useEffect(() => {
    if (!props.active || mode !== "study") return;
    const h = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName || "";
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (hasOptions && !checked && /^[a-dA-D]$/.test(e.key)) {
        setPick("abcd".indexOf(e.key.toLowerCase()));
      }
      else if (e.key === "Enter" && hasOptions && !checked && pick != null && stage < 2) {
        e.preventDefault();
        checkAttempt();
      }
      else if (e.key === "t" || e.key === "T") {
        // On an attemptable question card the theory stays shut until
        // the attempt is checked (or skipped via Still shaky).
        if (stage === 0 && !(hasOptions && card?.kind === "pyq" && !checked)) setStageN(1);
      }
      else if (e.key === " ") {
        e.preventDefault();
        if (hasOptions && card?.kind === "pyq" && !checked) return;
        if (stage === 1) setStageN(2);
        else if (stage === 0) setStageN(1);
      } else if (e.key === "1") { if (!(hasOptions && card?.kind === "pyq") && (stage >= 2 || (card?.kind === "uploaded" && stage >= 1))) markCard("shaky"); }
      else if (e.key === "2") { if (!(hasOptions && card?.kind === "pyq") && (stage >= 2 || (card?.kind === "uploaded" && stage >= 1))) markCard("got"); }
    };
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  });

  // ---- derived session stats
  const sessGot = Object.values(session.marks).filter((m) => m === "got").length;
  const sessShaky = Object.values(session.marks).filter((m) => m === "shaky").length;
  const sessSeen = Object.keys(session.seen).length;
  const marked = sessGot + sessShaky;
  // Session score is NET accuracy under ESE marking (+2 / −0.66):
  // it can go below 0 when shaky marks outweigh got-it marks.
  const acc = netAccuracyOr0(sessGot, marked);
  let streak = 0;
  for (let i = session.seq.length - 1; i >= 0; i--) {
    if (session.seq[i] === "got") streak++;
    else break;
  }

  const subjCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const c of props.cards) counts[c.subj] = (counts[c.subj] || 0) + 1;
    return counts;
  }, [props.cards]);
  const subjName = (k: string) => props.cards.find((c) => c.subj === k)?.subjName ?? k;
  // Today's plan, live from the daywise plan (lib/dayplan): the
  // dominant subject of today's set is the "current subject" the
  // quick-start chip below rests on, and the set's subject mix is
  // the day's subjects to be covered.
  const planModel = useMemo(() => computePlanModel(prog, props.cards), [prog, props.cards]);
  const focusSubjKey =
    planModel.todayPlan?.subj ??
    ROTATION[planModel.todayIdx % Math.max(1, ROTATION.length)] ??
    "CPM";
  // The day's subjects to be covered: the subjects in today's planned
  // set — the planner's one-subject focus for today (plus any subject
  // added once it was finished), or the user's own pick when one is
  // saved on the cover planner — in plan order.
  // Falls back to just the focus subject when no day can be laid out
  // (exam reached / empty set).
  const todaySubjKeys = useMemo(() => {
    const keys = (planModel.todayPlan?.subjects ?? [])
      .map((s) => s.key)
      .filter((k) => subjCounts[k]);
    return keys.length > 0 ? keys : [focusSubjKey];
  }, [planModel, subjCounts, focusSubjKey]);

  // ---- Subject dropdown on the current-subject chip (user requests,
  // 2026-11-21: "remove the multiple filters in image1 instead put a
  // drop down in image2 so that it can filter automatically", then
  // "this pill should only contain the days subject to be covered"):
  // the current-subject chip itself is a dropdown whose list holds
  // ONLY the day's subjects to be covered (todaySubjKeys above) —
  // picking one filters the list to that subject immediately, no
  // Apply button, no reload. The chip's value is the active
  // subject-block preset ("" = none, resting on today's subjects), so
  // the filter row, the other quick starts and the cover's subject
  // blocks all return it to the resting state; a subject opened from
  // the cover that is not in today's set is still listed while it is
  // the active filter, so the select always has a matching option.
  // Today's subjects themselves are picked on the cover's Daywise
  // planner — this chip only filters what is on screen here.
  const chipSubj = activeChip.startsWith("subj:") ? activeChip.slice("subj:".length) : "";
  // The chip's dropdown menu is a custom popover, not a native
  // <select> list (user request 2026-11-21: "add the frosted glass
  // effect in the dropdown and fix the formatting as well"): a native
  // option list is drawn by the OS — plain white, full-size type,
  // bleeding past the pill — and cannot take the deck's frosted-glass
  // treatment. The popover below is a real element: translucent card
  // fill + backdrop blur, one tidy row per subject, the active
  // subject checked. It closes on an outside tap, on Escape, and the
  // moment a subject is picked (the pick still filters immediately).
  const [chipMenuOpen, setChipMenuOpen] = useState(false);
  const chipDdRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!chipMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (chipDdRef.current && !chipDdRef.current.contains(e.target as Node)) {
        setChipMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setChipMenuOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [chipMenuOpen]);
  const chipRestLabel = planModel.todayPlan
    ? `Today · ${planModel.todayPlan.subjLabel}`
    : `${subjName(focusSubjKey)} — current subject`;
  const chipMenuKeys =
    chipSubj && !todaySubjKeys.includes(chipSubj)
      ? [...todaySubjKeys, chipSubj]
      : todaySubjKeys;
  const uploadedCount = useMemo(
    () => props.cards.filter((c) => c.kind === "uploaded").length,
    [props.cards],
  );

  const deckParts: string[] = setIds
    ? [setLabel || "Set from the cover"]
    : [
        filters.deck === "all" ? "All cards" : filters.deck === "pyq" ? "PYQ questions" : filters.deck === "theory" ? "Theory cards" : filters.deck === "uploaded" ? "Uploaded cards" : "Uncovered",
      ];
  if (!setIds) {
    if (filters.subj !== "all") deckParts.push(subjName(filters.subj));
    if (filters.year !== "all") deckParts.push("ESE " + filters.year);
    if (filters.query.trim()) deckParts.push("“" + filters.query.trim() + "”");
  }
  if (filters.shuffle) {
    deckParts.push(dealBack.size ? "shuffled · unseen first — attempted cards at the end" : "shuffled");
  } else if (qSkip.size && mode === "study") {
    deckParts.push("today's attempted questions left out");
  }
  if (!filters.shuffle && !setIds && backSet.size) {
    deckParts.push("unseen first — attempted cards at the end");
  }

  // The study list is empty only because every question in it has
  // been attempted today and attempted questions stay out for the
  // rest of the day.
  const qEmptied =
    list.length === 0 &&
    mode === "study" &&
    qSkip.size > 0 &&
    baseList.some((c) => isQuestionCard(c) && qSkip.has(c.id));

  const cw = Math.max(2, String(list.length).length);
  const padN = (n: number) => String(n).padStart(cw, "0");

  const isTheoryLike = !!card && (card.kind === "theory" || (card.kind === "uploaded" && card.uplKind === "theory"));
  const isUpFlash = !!card && card.kind === "uploaded" && card.uplKind !== "theory";
  const markReady = !!card && (stage >= 2 || (card.kind === "uploaded" && stage >= 1));

  // ---- MCQ attempt (question cards whose four options were restored)
  const hasOptions =
    !!card &&
    (card.kind === "pyq" || card.kind === "uncovered") &&
    Array.isArray(card.options) &&
    card.options.length === 4;
  const correctIdx = card?.ans ? "ABCD".indexOf(card.ans) : -1;
  const attemptCorrect = checked && pick != null && pick === correctIdx;
  // A PYQ card with a verified answer key: the attempt itself decides
  // the mark (correct → got, wrong or skipped → shaky), so there is no
  // manual Got it button for these cards and accuracy comes from right
  // vs wrong answers, not self-assessment. The one manual control is
  // Still shaky beside the attempt button — the skip path above.
  const isAttemptQ = hasOptions && card?.kind === "pyq";

  function attemptFeedback(correct: boolean) {
    if (REDUCED_MOTION) return;
    if (correct) {
      setShowPop(true);
      window.clearTimeout(popTimer.current);
      popTimer.current = window.setTimeout(() => setShowPop(false), 720);
    } else {
      setShaking(true);
      window.setTimeout(() => setShaking(false), 470);
    }
  }

  function checkAttempt() {
    if (!card || pick == null || checked) return;
    setChecked(true);
    setStage(2);
    props.onSeen(card.id);
    if (card.kind === "pyq") {
      // The verdict IS the mark — saved to the server immediately, so
      // session accuracy, the planner and the shaky pile all follow
      // from the attempt. No auto-advance: the theory and explanation
      // that just opened are the point of the card.
      const correct = pick === correctIdx;
      api.markCard(card, correct ? "got" : "shaky");
      attemptFeedback(correct);
    }
  }

  /** Still shaky before attempting: skip the pick, count the card as
   *  not correct (the shaky mark puts it in the revision pile) and open
   *  the theory straight away. */
  function skipAsShaky() {
    if (!card || checked || card.kind !== "pyq") return;
    setPick(null);
    setSkipped(true);
    setChecked(true);
    setStage(2);
    props.onSeen(card.id);
    api.markCard(card, "shaky");
    attemptFeedback(false);
  }

  const askTopic = card
    ? isTheoryLike
      ? card.title ?? card.subjName
      : card.kind === "uploaded"
        ? (card.stem ?? card.subjName)
        : splitSubtopic(card.theory).label || card.subjName
    : "";

  // The card in front of the user, for the assistant's "this card"
  // changes — sent when the panel is opened from here.
  const currentCardCtx: CurrentCardContext | undefined = card
    ? { id: card.id, kind: card.kind, subjName: card.subjName, title: askTopic }
    : undefined;

  // ---- self-tagging (question cards): the deck's automatic subject
  // classification filed a share of questions under the wrong subject,
  // so the user can re-file a question themselves. The override lives
  // in server progress (prog.tags) and the cards in props.cards
  // already carry it; CARD_BY_ID keeps the deck's original subject
  // for the "deck's tag" line and the reset.
  const isTaggable = !!card && (card.kind === "pyq" || card.kind === "uncovered");
  const origCard = card ? CARD_BY_ID[card.id] : undefined;
  const userTag = card ? prog.tags[String(card.id)] : undefined;
  const origSubjName = origCard?.subjName ?? "";

  function saveTag() {
    if (!card || !origCard) return;
    // Picking the deck's own subject again is the same as no tag.
    api.setCardTag(card.id, tagSel === origCard.subj ? null : tagSel);
    setTagOpen(false);
  }

  return (
    <>
      {props.designPref === "dashboard" && (
        <DashboardNav
          top
          label="Dashboard sections"
          items={[
            { key: "cover", label: "Overview", onClick: props.onCover },
            { key: "study", label: "Study", active: true },
            { key: "ask", label: "Ask AI", onClick: () => props.onAsk("", currentCardCtx) },
          ]}
        />
      )}
      <section className="hero hero-strip" aria-label="Deck overview">
        <div className="hero-strip-lead">
          <h1>Ready to revise?</h1>
          <p className="hero-strip-meta">
            <span><b>ESE</b> · Paper-II Civil</span>
            <span>Flashcards · v3 deck</span>
            <span>PYQ-mapped flashcards + theory cards</span>
            <span>ESE 2017–2026 · 1,588 cards</span>
          </p>
        </div>
        <div className="hero-strip-counts">
          <span className="hero-strip-count"><b>88</b><span>Theory cards</span></span>
          <span className="hero-strip-count"><b>1,500</b><span>PYQ questions</span></span>
          <span className="hero-strip-count"><b>0</b><span>Uncovered</span></span>
        </div>
        <button
          className="startbtn"
          type="button"
          onClick={(e) => { e.currentTarget.blur(); snapshotQSkip(card?.id); setMode("study"); scrollToStage(); }}
        >
          <span>Start session</span>
          <span className="arr" aria-hidden="true">→</span>
        </button>
      </section>

      <div className="topbar">
        <div className="topbar-row">
          <button className="navbtn coverbtn" type="button" onClick={props.onCover}>← Cover</button>
          <div className="pos">
            {card ? (
              <>Card {safeIdx + 1} <small>of {list.length}</small></>
            ) : (
              "No cards in this deck"
            )}
          </div>
          <div className="session" aria-label="This session">
            <span>Seen <b key={"s" + sessSeen} className="pop">{sessSeen}</b></span>
            <span className="got">Got it <b key={"g" + sessGot} className="pop">{sessGot}</b></span>
            <span className="shaky">Shaky <b key={"h" + sessShaky} className="pop">{sessShaky}</b></span>
          </div>
        </div>
        <div className="track" aria-hidden="true">
          <i style={{ width: (list.length ? ((safeIdx + 1) / list.length) * 100 : 0) + "%" }} />
        </div>
        <div className="deckline">
          <b>{list.length}</b> cards · {deckParts.join(" · ")} · ESE Paper-II 2017–2026, v3 deck
        </div>
      </div>

      <div className="menulab">Menu — deck, filters, shuffle</div>
      <div className="menurow">
        <div className="modetabs" role="group" aria-label="View mode">
          <button type="button" aria-pressed={mode === "study"} onClick={() => { snapshotQSkip(card?.id); setMode("study"); }}>Study cards</button>
          <button type="button" aria-pressed={mode === "browse"} onClick={() => { snapshotQSkip(card?.id); setMode("browse"); }}>Browse all</button>
        </div>
      </div>

      <div className="chips" aria-label="Quick starts">
        <div className="chipdd-wrap" ref={chipDdRef}>
          <button
            type="button"
            className={"chip chipdd" + (chipSubj ? " on" : "")}
            aria-haspopup="listbox"
            aria-expanded={chipMenuOpen}
            aria-label="Today's subjects — pick one of today's subjects to filter the questions"
            onClick={() => setChipMenuOpen((o) => !o)}
          >
            <span className="dot" aria-hidden="true">●</span>
            <span className="chipdd-label">{chipSubj ? subjName(chipSubj) : chipRestLabel}</span>
            <span className="chipdd-arrow" aria-hidden="true">▾</span>
          </button>
          {chipMenuOpen && (
            <div className="chipdd-menu" role="listbox" aria-label="Today's subjects">
              <div className="chipdd-head" aria-hidden="true">{chipRestLabel}</div>
              {chipMenuKeys.map((k) => (
                <button
                  key={k}
                  type="button"
                  role="option"
                  aria-selected={chipSubj === k}
                  className={"chipdd-opt" + (chipSubj === k ? " sel" : "")}
                  onClick={() => {
                    setChipMenuOpen(false);
                    applyPreset("subj:" + k);
                  }}
                >
                  <span className="chipdd-opt-name">{subjName(k)}</span>
                  {chipSubj === k && (
                    <span className="chipdd-check" aria-hidden="true">✓</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
        <button type="button" className={"chip" + (activeChip === "all" ? " on" : "")} onClick={() => applyPreset("all")}>Everything</button>
        <button type="button" className={"chip" + (activeChip === "pyq" ? " on" : "")} onClick={() => applyPreset("pyq")}>PYQ questions only</button>
        <button type="button" className={"chip" + (activeChip === "theory" ? " on" : "")} onClick={() => applyPreset("theory")}>Theory cards only</button>
        <button type="button" className={"chip" + (activeChip === "uncovered" ? " on" : "")} onClick={() => applyPreset("uncovered")}>Uncovered — no verified answer</button>
        {uploadedCount > 0 && (
          <button type="button" className={"chip" + (activeChip === "uploaded" ? " on" : "")} onClick={() => applyPreset("uploaded")}>
            Uploaded — your files ({uploadedCount})
          </button>
        )}
      </div>

      <div className="filters">
        <div className="full" style={{ position: "relative" }}>
          <label htmlFor="fSearch">Search cards</label>
          <input
            ref={searchRef}
            type="search"
            id="fSearch"
            placeholder="Search question, theory, subject… (e.g. Bogue, float, CBR)"
            autoComplete="off"
            value={searchInput}
            onChange={(e) => { setSearchInput(e.target.value); }}
          />
        </div>
        <div>
          <label htmlFor="fDeck">Deck</label>
          <select id="fDeck" value={filters.deck} onChange={(e) => filterChange({ deck: e.target.value })}>
            <option value="all">All cards</option>
            <option value="pyq">PYQ questions (1,500)</option>
            <option value="theory">Theory cards (88)</option>
            <option value="uncovered">Uncovered (0)</option>
            {uploadedCount > 0 && <option value="uploaded">Uploaded ({uploadedCount})</option>}
          </select>
        </div>
        <div>
          <label htmlFor="fSubj">Subject</label>
          <select id="fSubj" value={filters.subj} onChange={(e) => filterChange({ subj: e.target.value })}>
            <option value="all">All subjects</option>
            {SUBJ_ORDER.filter((k) => subjCounts[k]).map((k) => (
              <option key={k} value={k}>{subjName(k)} ({subjCounts[k]})</option>
            ))}
            {subjCounts["Uploaded"] ? (
              <option value="Uploaded">Uploaded ({subjCounts["Uploaded"]})</option>
            ) : null}
          </select>
        </div>
        <div>
          <label htmlFor="fYear">Year</label>
          <select id="fYear" value={filters.year} onChange={(e) => filterChange({ year: e.target.value })}>
            <option value="all">All years</option>
            {Array.from({ length: 10 }, (_, i) => 2017 + i).map((y) => (
              <option key={y} value={String(y)}>ESE {y}</option>
            ))}
          </select>
        </div>
        <div className="shufflewrap">
          <button
            className="shufflebtn"
            type="button"
            aria-pressed={filters.shuffle}
            title="Shuffle the current deck — unseen cards first, cards already attempted or read at the end"
            onClick={() => {
              setSetIds(null);
              setActiveChip("");
              if (filters.shuffle) {
                // Back to deck order — stay on the card being viewed
                // (kept out of the rest-of-day skip snapshot for as
                // long as it is on screen; it drops out when left).
                snapshotQSkip(card?.id);
                if (card) setKeepId(card.id);
                setFilters((f) => ({ ...f, shuffle: false }));
              } else {
                // Into a fresh random order, starting from its first card.
                // (Pinning the current card here — the old behaviour — left
                // the same card on screen, so Shuffle looked like it did
                // nothing.) The deal is reordered unseen-first: cards
                // already attempted or read go to the end of the deal.
                snapshotQSkip();
                setDealBack(workedSet());
                setFilters((f) => ({ ...f, shuffle: true, seed: freshSeed() }));
                setIdx(0);
                setStage(0);
                window.scrollTo({ top: 0 });
              }
            }}
          >
            ⇄ Shuffle
          </button>
          {filters.shuffle && (
            <button
              className="shufflebtn"
              type="button"
              title="Deal a new random order — unseen cards first, attempted cards at the end"
              onClick={() => {
                setSetIds(null);
                setActiveChip("");
                snapshotQSkip();
                setDealBack(workedSet());
                setFilters((f) => ({ ...f, seed: freshSeed() }));
                setIdx(0);
                setStage(0);
                window.scrollTo({ top: 0 });
              }}
            >
              ↻ Re-shuffle
            </button>
          )}
        </div>
      </div>

      {mode === "study" && card && (
        <main>
          <section className="stage" aria-label="Study card" ref={stageRef}>
            <div className="stagetop">
              <span className="sl">Study session</span>
              <span className="stagecounter">{padN(safeIdx + 1)} / {padN(list.length)}</span>
            </div>
            <article className={"card" + (shaking ? " shake" : "")} aria-live="polite">
              <div key={card.id} className={REDUCED_MOTION ? undefined : "card-in"}>
                <div className="meta">
                  <span className={badgeFor(card).cls}>{badgeFor(card).text}</span>
                  <span className="subj">{card.subjName}</span>
                  {isTaggable && userTag && (
                    <span className="tagflag" title={`Your tag — the deck had this question under ${origSubjName}`}>
                      your tag
                    </span>
                  )}
                  {isTaggable && (
                    <button
                      className="tagbtn"
                      type="button"
                      aria-expanded={tagOpen}
                      onClick={() => { setTagSel(card.subj); setTagOpen((v) => !v); }}
                    >
                      {tagOpen ? "Close" : userTag ? "Change tag" : "Wrong subject? Re-tag"}
                    </button>
                  )}
                  {getMark(card.id) && (
                    <span className={"markflag " + getMark(card.id)}>
                      {getMark(card.id) === "got" ? "✓ got it" : "↺ still shaky"}
                    </span>
                  )}
                </div>

                {isTaggable && tagOpen && (
                  <div className="tagedit">
                    <label htmlFor="tagSel">File this question under</label>
                    <div className="tagedit-row">
                      <select
                        id="tagSel"
                        name="subj"
                        value={tagSel}
                        onChange={(e) => setTagSel(e.target.value)}
                      >
                        {SUBJ_ORDER.map((k) => (
                          <option key={k} value={k}>
                            {(SUBJ_NAMES[k] ?? k) + (origCard && k === origCard.subj ? " (deck's tag)" : "")}
                          </option>
                        ))}
                      </select>
                      <button className="btn primary" type="button" onClick={saveTag}>
                        Save tag
                      </button>
                      {userTag && (
                        <button
                          className="btn ghost"
                          type="button"
                          onClick={() => { api.setCardTag(card.id, null); setTagOpen(false); }}
                        >
                          Reset to deck's tag
                        </button>
                      )}
                    </div>
                    <p className="tagedit-note">
                      {userTag ? (
                        <>
                          You filed this question under <b>{card.subjName}</b> — the deck's
                          classifier had it under <b>{origSubjName}</b>.
                        </>
                      ) : (
                        <>
                          The deck's classifier filed this under <b>{origSubjName}</b>. If that's
                          the wrong subject, pick the right one: the question moves there
                          everywhere — this tab's subject filter, the cover's per-subject
                          progress and the daywise planner.
                        </>
                      )}{" "}
                      Your tag is saved on the server, so it survives reloads.
                    </p>
                  </div>
                )}

                {isTheoryLike ? (
                  <>
                    <Html className="front title" html={formatMath(card.title ?? "")} />
                    <div className="recall">
                      {card.kind === "uploaded"
                        ? `From your uploaded file — ${card.sourceFile ?? ""}. Recall what this section covers first — then reveal it.`
                        : "Recall the rules, formulas and code values for this subtopic first — then reveal the theory."}
                    </div>
                  </>
                ) : (
                  <>
                    <Html className="front" html={stemHTML(card)} />
                    <Html html={questionFigureHTML(card)} />
                    {card.kind === "uncovered" && (
                      <div className="recall">
                        No verified answer exists for this question in the v3 set — work it from the notes pointer below.
                      </div>
                    )}
                    {card.kind === "uploaded" && (
                      <div className="recall">
                        From your uploaded file — {card.sourceFile ?? ""}. Say the answer out loud first — then reveal it.
                      </div>
                    )}
                    {hasOptions && !checked && (
                      <div className="recall">
                        {card.kind === "pyq"
                          ? "Attempt it: pick one of the four options, then check your answer — the theory and explanation open up after, and the result is your mark. Can't attempt it? Tap Still shaky to go straight to the theory — it counts as not correct."
                          : "Pick the option you think is right, then save your pick — there's no verified answer to check against, so use the notes pointer below."}
                      </div>
                    )}
                    {hasOptions && (
                      <div className="opts attempt" role="group" aria-label="Answer options">
                        {(card.options ?? []).map((o, i) => {
                          const cls =
                            "optbtn" +
                            (pick === i && !checked ? " sel" : "") +
                            (checked && card.kind === "pyq" && i === correctIdx ? " right" : "") +
                            (checked && card.kind === "pyq" && pick === i && i !== correctIdx ? " wrong" : "") +
                            (checked && card.kind === "uncovered" && pick === i ? " sel" : "");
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
                              {checked && card.kind === "pyq" && i === correctIdx && (
                                <span className="opttag">correct</span>
                              )}
                              {checked && pick === i && i !== correctIdx && (
                                <span className="opttag">your pick</span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {checked && card.kind === "pyq" && skipped && (
                      <div className="attemptres no" role="status">
                        <b>Still shaky — counted as not correct.</b> You skipped the attempt, so no
                        pick was saved, and the card joins your shaky pile for revision. The answer
                        is ({card.ans}) — the theory and explanation below cover the rule it tests.
                      </div>
                    )}
                    {checked && card.kind === "pyq" && !skipped && (
                      <div className={"attemptres " + (attemptCorrect ? "ok" : "no")} role="status">
                        {attemptCorrect ? (
                          <>
                            <b>✓ Correct — answer ({card.ans}).</b> That's +2 under ESE marking, and the
                            card is counted as Got it. Now read the theory and explanation below.
                          </>
                        ) : (
                          <>
                            <b>
                              ✗ Not quite — you picked ({pick != null ? "ABCD"[pick] : "—"}); the answer is
                              ({card.ans}).
                            </b>{" "}
                            That's −0.66 under ESE marking, and the card joins your shaky pile. The theory
                            and explanation below show why.
                          </>
                        )}
                      </div>
                    )}
                    {checked && card.kind === "uncovered" && (
                      <div className="attemptres pick" role="status">
                        <b>Your pick: ({pick != null ? "ABCD"[pick] : "—"}).</b> This card has no verified
                        answer, so there's no right or wrong here — work it through from the notes pointer
                        below, then mark the card.
                      </div>
                    )}
                    {!hasOptions && card.kind === "pyq" && (
                      <div className="recall">
                        The four options for this question weren't captured in the source set — say your
                        answer out loud, then reveal the theory and the answer.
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

                {stage >= 1 && !isUpFlash && (
                  <section className="panel">
                    <h3>
                      {card.kind === "theory"
                        ? "Theory"
                        : card.kind === "uploaded"
                          ? "Section — from your file"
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
                    {card.kind === "uploaded" && (card.imgBack?.length ?? 0) > 0 && (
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

                {stage >= 1 && isUpFlash && (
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

                {stage >= 2 && card.kind === "theory" && (
                  <section className="panel answer">
                    <h3>Watch out — the trap PYQs set</h3>
                    <Html html={theoryHTML(card.back)} />
                  </section>
                )}
                {stage >= 2 && card.kind === "uncovered" && (
                  <section className="panel answer">
                    <h3>Answer status</h3>
                    <div className="notverified">
                      <b>Not verified.</b> {card.back} Treat this card as a pointer to revise the topic, not as a
                      solved question.
                    </div>
                  </section>
                )}
                {stage >= 2 && card.kind === "pyq" && (
                  <section className="panel answer">
                    <h3>Answer &amp; explanation</h3>
                    {card.ans && (
                      <div className="ansletter">Answer <b>({card.ans})</b></div>
                    )}
                    <Html html={richText(card.back)} />
                  </section>
                )}

                <button className="askbtn" type="button" onClick={() => props.onAsk(askTopic, currentCardCtx)}>
                  <span className="q" aria-hidden="true">?</span>
                  <span>Ask about this — {askTopic}</span>
                </button>
              </div>
            </article>
            <div className={"markpop" + (showPop ? " show" : "")} aria-hidden="true">
              <span>✓</span>
            </div>
            <div className="actions">
              {isAttemptQ && !checked && (
                <>
                  <button
                    className="btn primary"
                    type="button"
                    disabled={pick == null}
                    onClick={checkAttempt}
                  >
                    Attempt — check my answer&nbsp; <span aria-hidden="true">→</span>
                  </button>
                  <button className="btn shaky" type="button" onClick={skipAsShaky}>
                    ↺ Still shaky — show the theory
                  </button>
                </>
              )}
              {!isAttemptQ && hasOptions && !checked && stage < 2 && (
                <>
                  <button
                    className="btn primary"
                    type="button"
                    disabled={pick == null}
                    onClick={checkAttempt}
                  >
                    Save my pick
                  </button>
                  {stage === 0 && (
                    <button className="btn ghost" type="button" onClick={() => setStageN(1)}>
                      Show theory first
                    </button>
                  )}
                  {stage === 1 && (
                    <button className="btn ghost" type="button" onClick={() => setStageN(2)}>
                      Show notes pointer
                    </button>
                  )}
                </>
              )}
              {!(hasOptions && !checked && stage < 2) && stage === 0 && (
                <button className="btn primary" type="button" onClick={() => setStageN(1)}>
                  {isUpFlash ? (
                    <>Show answer&nbsp; <span aria-hidden="true">→</span></>
                  ) : (
                    <>Show theory&nbsp; <span aria-hidden="true">→</span></>
                  )}
                </button>
              )}
              {!(hasOptions && !checked && stage < 2) && stage === 1 && !markReady && (
                <button className="btn primary" type="button" onClick={() => setStageN(2)}>
                  {card.kind === "theory"
                    ? "Show the trap to watch for"
                    : card.kind === "uncovered"
                      ? "Show answer status"
                      : "Show answer"}
                </button>
              )}
              {markReady && !isAttemptQ && (
                <>
                  <button className="btn shaky" type="button" onClick={() => markCard("shaky")}>↺ Still shaky</button>
                  <button className="btn got" type="button" onClick={() => markCard("got")}>✓ Got it — next</button>
                </>
              )}
              {markReady && isAttemptQ && safeIdx < list.length - 1 && (
                <button className="btn primary" type="button" onClick={() => go(1)}>
                  Next card&nbsp; <span aria-hidden="true">→</span>
                </button>
              )}
            </div>
            <div className="stagefoot">
              <div className="timerwrap">
                <span className="timer" key={elapsed}>{fmtTime(elapsed)}</span>
                <button
                  className="pausebtn"
                  type="button"
                  aria-pressed={paused}
                  onClick={(e) => { setPaused((v) => !v); e.currentTarget.blur(); }}
                >
                  {paused ? "Resume" : "Pause"}
                </button>
              </div>
              <div className="scorewrap">
                <span className="scorelab">Got it</span>
                <span className="scorenum"><CountUp target={sessGot} duration={450} /></span>
              </div>
            </div>
          </section>

          <nav className="pager" aria-label="Card navigation">
            <button className="navbtn" type="button" disabled={safeIdx <= 0} onClick={() => go(-1)}>← Prev</button>
            <span className="where">{safeIdx + 1} / {list.length}</span>
            <span className="spacer" />
            <button className="navbtn" type="button" disabled={safeIdx >= list.length - 1} onClick={() => go(1)}>Next →</button>
          </nav>

          <section className="summary" aria-label="Session summary">
            <div className="sumtop"><span><b>Session</b> summary</span><span>This session only</span></div>
            <div className="sumscore-lab">Score</div>
            <div className="sumscore"><CountUp target={acc} duration={500} /></div>
            <div className="sumof">Net score / 100 · ESE marking (+2 / −0.66) — can go below 0</div>
            <div className="chartwrap">
              <SummaryChart seq={session.seq} />
            </div>
            <div className="chartlab"><span>Session progress</span><span>Accuracy as you mark</span></div>
            <div className="sumrows">
              <div className="sumrow"><span className="k">Accuracy</span><span className="v">{marked ? acc + "%" : "—"}</span></div>
              <div className="sumrow"><span className="k">Time</span><span className="v">{fmtTime(elapsed)}</span></div>
              <div className="sumrow"><span className="k">Streak</span><span className="v">{streak}</span></div>
            </div>
            <button
              className="againbtn"
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                snapshotQSkip();
                props.onResetSession();
                setElapsed(0);
                setPaused(false);
                setIdx(0);
                setStage(0);
                scrollToStage();
              }}
            >
              <span className="big">Again</span>
              <span className="row"><span>Repeat session — clear marks &amp; restart</span><span aria-hidden="true">→</span></span>
            </button>
          </section>
        </main>
      )}

      {mode === "browse" && (
        <main>
          <div className="browsetools">
            <span className="n">{list.length} cards in this deck — tap one to study it</span>
            <button className="navbtn" type="button" onClick={props.onUpload}>
              Upload cards
            </button>
          </div>
          <div>
            {list.slice(0, browseShown).map((c) => {
              const m = getMark(c.id);
              const theoryLike = c.kind === "theory" || (c.kind === "uploaded" && c.uplKind === "theory");
              const rb = c.kind === "uploaded" ? "Upl." : c.kind === "theory" ? "Theory" : c.kind === "uncovered" ? "Uncov." : "PYQ";
              const meta = c.kind === "uploaded"
                ? `${c.subjName} · ${c.sourceFile ?? ""}`
                : c.kind === "theory" ? c.subjName : `ESE ${c.year} Q${c.q} · ${c.subjName}`;
              return (
                <button
                  key={c.id}
                  className="rowitem"
                  type="button"
                  onClick={() => {
                    // Opened on purpose from the index: an attempted
                    // question leaves the rest-of-day skip set for
                    // this visit (it drops out again when left).
                    if (isQuestionCard(c) && qSkip.has(c.id)) {
                      setQSkip((prev) => { const s = new Set(prev); s.delete(c.id); return s; });
                    }
                    setKeepId(c.id);
                    setStage(0);
                    setMode("study");
                    window.scrollTo({ top: 0 });
                  }}
                >
                  <span className={"rb " + c.kind}>{rb}</span>
                  <span className="rt">
                    <Html as="span" html={formatMath(theoryLike ? (c.title ?? "") : stemText(c))} />
                    <small>{meta}</small>
                  </span>
                  {m && <span className={"rm " + m}>{m === "got" ? "✓" : "↺"}</span>}
                </button>
              );
            })}
          </div>
          {list.length > browseShown && (
            <button className="btn morebtn" type="button" onClick={() => setBrowseShown((n) => n + 150)}>
              Show more cards ({list.length - browseShown} left)
            </button>
          )}
        </main>
      )}

      {list.length === 0 && (
        <div className="empty">
          {qEmptied ? (
            <>
              <b>Nothing left for today.</b>
              <br />
              Every question in this list has been attempted today, and attempted questions
              stay out of the Questions list for the rest of the day — they'll be back
              tomorrow. To look at one again today, open it from Browse all.
            </>
          ) : (
            <>
              <b>No cards match.</b>
              <br />
              Loosen a filter — clear the search, or pick “All subjects / All years”.
            </>
          )}
        </div>
      )}

      <footer>
        <p>
          <b>How to use a card:</b> on a question card, <b>attempt it</b> — pick one of the four options and
          check your answer — then read the <b>theory</b> (the rule the question tests) and the{" "}
          <b>answer &amp; explanation</b>. The attempt is the mark: a correct pick counts as <b>Got it</b>,
          a wrong one as <b>Still shaky</b>. If you can't attempt a question, <b>Still shaky</b> beside the
          attempt button skips straight to the theory and counts as not correct. Theory cards you still mark
          yourself. Marks are saved on the server: these tabs start fresh every morning, showing only
          today's attempts and reads, while the cover keeps your all-time progress and shaky pile.
          In <b>Browse all</b> and the <b>Theory</b> list, unseen cards come first and the cards
          you've already attempted or read sit at the end — the order refreshes each time you
          open the list, so what you've covered sinks to the back as you work. <b>Shuffle</b>{" "}
          deals the same way: unseen cards first in random order, attempted cards at the end of
          the deal. And in the Questions list generally, a question you've attempted today drops
          out as soon as you move on from it and stays out for the rest of the day; Browse all
          still lists it (at the end), and tapping it there opens it once more.
        </p>
        <p>
          <b>Wrong subject?</b> Some questions were filed under the wrong subject when the deck was built.
          Use <b>Re-tag</b> on the card to file the question under the right subject yourself — your tag is
          saved on the server, and the question then counts under that subject in the filter above, the
          cover's per-subject progress and the daywise planner. A card carrying your tag shows a{" "}
          <b>“your tag”</b> marker, and you can reset it to the deck's tag from the same editor.
        </p>
        <p>
          <b>About this deck:</b> the v3 set built from your notes and ESE Paper-II PYQs 2017–2026 — 88
          subtopic theory cards and 1,500 PYQ flashcards with theory on every question. The 126 questions
          whose answers were never verified in v3 have since been keyed from the official UPSC answer
          keys — 122 scored, and the 4 UPSC dropped carry no scored answer — so no question in the deck
          is left unverified.
          The v3 build only kept a ~200-character snippet of each question; the full question text and the
          four options have been restored for 1,487 of the 1,500 question cards from the ESE PYQ practice
          set built from the same papers and from the papers' own parsed text — its answer key agrees with
          this deck's key on every comparable question. The last 13 — whose options survive only as formula
          images in the scanned papers — were read off the printed papers themselves, so every question
          card now carries its four options and can be attempted.
          Answers are web-sourced except where the official UPSC key was verified (2017, 2018, 2023, 2024,
          2025 — and, for 29 questions keyed later from the official keys, parts of 2019, 2020, 2021 and
          2022; the eleven 2026 questions among those 29 rest on coaching keys, as each card states).
        </p>
        <p>
          Keys: <kbd>←</kbd> <kbd>→</kbd> move · <kbd>A</kbd>–<kbd>D</kbd> pick an option · <kbd>Enter</kbd>{" "}
          check attempt · <kbd>T</kbd> theory · <kbd>Space</kbd> answer · <kbd>1</kbd> shaky · <kbd>2</kbd>{" "}
          got it (theory cards — question cards are marked by the attempt)
        </p>
      </footer>
    </>
  );
}

function SummaryChart({ seq }: { seq: Mark[] }) {
  if (!seq.length) {
    return (
      <div className="chartempty">
        No marks yet — your accuracy line builds here as you attempt questions and mark theory cards.
      </div>
    );
  }
  const W = 320, H = 92, pl = 6, pr = 6, pt = 10, pb = 8;
  let g = 0;
  const pts = seq.map((m, i) => {
    if (m === "got") g++;
    return netAccuracyOr0(g, i + 1);
  });
  const X = (i: number) => (seq.length === 1 ? W / 2 : pl + (i * (W - pl - pr)) / (seq.length - 1));
  // Net accuracy runs from the −33% floor to 100%.
  const Y = (a: number) => pt + ((100 - a) / (100 - NET_ACCURACY_FLOOR)) * (H - pt - pb);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Accuracy across the cards marked this session">
      {pts.map((a, i) => (
        <line
          key={"d" + i}
          x1={X(i).toFixed(1)} y1={Y(a).toFixed(1)}
          x2={X(i).toFixed(1)} y2={H - pb}
          className="sum-dash" strokeWidth="1" strokeDasharray="2 3"
        />
      ))}
      <line className="sum-base" x1={pl} y1={H - pb} x2={W - pr} y2={H - pb} strokeWidth="1.5" />
      {pts.length > 1 && (
        <polyline
          points={pts.map((a, i) => `${X(i).toFixed(1)},${Y(a).toFixed(1)}`).join(" ")}
          className="sum-line" fill="none" strokeWidth="2"
        />
      )}
      {pts.map((a, i) => (
        <circle className="sum-dot" key={"c" + i} cx={X(i).toFixed(1)} cy={Y(a).toFixed(1)} r="3" />
      ))}
    </svg>
  );
}
