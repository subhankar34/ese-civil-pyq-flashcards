// Daywise-plan computation, shared by the cover's DaywisePlan card, the
// cover Today card's "Current focus" block and the Study screen's
// "current subject" quick-start chip — so all three always name the
// same current subject: the dominant subject of today's planned set.
//
// The plan runs from the saved plan start to the ESE 2027 Prelims
// Paper-II Civil exam on Sunday 31 January 2027, built from the deck
// itself — 88 theory cards + 1,500 PYQ questions.
//
// THREE ROUNDS (user request, 2026-11-21: "cover everything thrice
// before the exam", with days allowed to mix subjects): every planned
// card is covered PLAN_ROUNDS times before the exam. A card's passes
// so far come from the server (getProgress `passes`: the distinct days
// it was read / marked, any completed card counting at least one).
// Today onward is recomputed live from that: each day's quota is the
// passes still left ÷ days left, rounded up (from a fresh deck that's
// about 6 theory + 54 questions a day).
//
// ONE SUBJECT A DAY (user request, 2026-11-28: "change the focus to
// one chapter per day if the subject gets completed in within the
// day then only add the other chapter", narrowing the 2026-11-21
// "Cluster it — 3-4 subjects a day" rule): each day's set is drawn
// from a FOCUS of PLAN_CLUSTER consecutive buckets in the rotation
// (the 16 subjects in deck order, CPM first, with the Unclassified
// PYQs as a final bucket) — and PLAN_CLUSTER is now 1, so the focus
// is a single subject: the day's rotation subject alone fills the
// day's quota. The focus slides one bucket forward each day, so
// every bucket gets its own focused day roughly once per rotation
// cycle and each subject is revisited across the rounds.
// Fewest-passes-first within the subject, so its round 1 cards are
// drawn before its round 2 cards. The next subject joins the day
// ONLY once the focus subject cannot fill the quota — its drawable
// cards (passes left, not already worked today) run short of the
// quota, whether that is true at the morning layout or happens
// mid-day as the user finishes the subject's cards and the dynamic
// replacement below refills the set: the draw then keeps walking
// forward through the rotation from just past the focus until the
// quota is met — the plan still empties the pool by the exam. A
// card appears at most once per day (one pass per day), so the same
// card recurs on later days until its three passes are done;
// anything missed on a day simply stays in the pool and rolls
// forward.
//
// DAILY SUBJECTS PICK (user request, 2026-11-21: "add a dropdown to
// select the daily subjects"): the user can override today's focus
// from the DaywisePlan dropdowns. The pick is saved server-side with
// its day (getProgress `dailySubjects` / `dailySubjectsDay`); when it
// matches today, today's set is drawn from the picked subjects
// first (same quota, fewest-passes-first, spill to the rotation only
// if a picked subject runs dry). Tomorrow falls back to the automatic
// focus unless a new pick is saved.
//
// DYNAMIC REPLACEMENT (user request, 2026-11-25: "update the planners
// dynamically if a chapter is completed then it gets replaced by
// another chapter"): today's set is the day's still-to-do work, not a
// fixed morning list. A card already worked today (theory read today
// / question marked today, from getProgress's per-day stores) is
// held out of today's draw — the plan's own one-pass-per-day rule,
// which the pass-count ordering alone could not guarantee: when a
// subject's remaining queue ran shallow, a chapter finished that
// morning was drawn straight back into today's set. The day's quota
// is unchanged, so the freed slot is refilled from the rest of the
// pool (the day's focus subject first, then the rotation spill) with
// the next chapter in line — which is also how the next subject
// joins today once the focus subject is finished. Held-back cards
// keep their remaining passes and
// rejoin the pool from tomorrow, so no pass is lost or doubled and
// the three-round finish stays exact. Every planner surface reads
// today's set from this one model, so they all update together the
// moment a card is worked.
//
// Past days are laid out from the plan start over the full deck with
// the ORIGINAL single-round rule (that is the plan they were actually
// set under), and their state is read off the same saved progress.

import { ALL, SUBJ_LIST, SUBJ_TOTALS, type Card } from "./deck";
import type { ProgressData } from "./progress";

export const PLAN_EXAM_DATE = new Date(2027, 0, 31);

/** How many times the plan covers every card before the exam. */
export const PLAN_ROUNDS = 3;

/** How many subject buckets one day's set is focused on: ONE since
 *  2026-11-28 (see the header note) — the day's rotation subject
 *  alone fills the day's quota, and the next subject is drawn only
 *  once that subject cannot fill it. */
export const PLAN_CLUSTER = 1;

/** The 16 subjects in deck order, rotated so CPM comes first. */
export const ROTATION: string[] = (() => {
  const i = SUBJ_LIST.indexOf("CPM");
  return i > 0 ? [...SUBJ_LIST.slice(i), ...SUBJ_LIST.slice(0, i)] : [...SUBJ_LIST];
})();

function dayStart(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}
function dateFromStr(s: string): Date {
  const [y = 1970, m = 1, d = 1] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function addDays(d: Date, n: number): Date {
  const x = dayStart(d);
  x.setDate(x.getDate() + n);
  return x;
}

/** How many times a card has been covered so far: the server's pass
 *  count (distinct days worked), falling back to 1 for a card that is
 *  complete all-time (read / marked) if no count came back. */
export function cardPasses(
  prog: ProgressData,
  cardId: number,
  readSet: Set<number>,
  markedSet: Set<number>,
): number {
  const n = prog.passes[String(cardId)];
  if (typeof n === "number") return n;
  return readSet.has(cardId) || markedSet.has(cardId) ? 1 : 0;
}

export interface PlanSubjectMix {
  key: string;
  name: string;
  theory: number;
  questions: number;
}

export interface PlanDay {
  date: Date;
  /** Dominant subject of the day's set (most cards; ties break by the
   *  day's rotation order) — the "current subject" surfaces use it. */
  subj: string;
  subjName: string;
  /** Display label: the single subject's name, or "Name + N more"
   *  when the day's set mixes subjects. */
  subjLabel: string;
  /** The day's set broken down by subject, in rotation order. */
  subjects: PlanSubjectMix[];
  /** Pass range covered by the day's set (0-based: 0 = first cover).
   *  -1 when the set is empty. Past days are laid out under the
   *  original single-round plan, so theirs is always 0. */
  minPass: number;
  maxPass: number;
  theory: Card[];
  questions: Card[];
}

/** "Round 2" / "Rounds 1–2" label for a day's set, or "" when empty. */
export function dayRoundLabel(day: PlanDay): string {
  if (day.theory.length + day.questions.length === 0 || day.minPass < 0) return "";
  return day.minPass === day.maxPass
    ? `Round ${day.minPass + 1}`
    : `Rounds ${day.minPass + 1}–${day.maxPass + 1}`;
}

/** Subject breakdown + dominant subject + label for one day's set. */
function mixOf(
  theory: Card[],
  questions: Card[],
  firstIdx: number,
): { subj: string; subjName: string; subjLabel: string; subjects: PlanSubjectMix[] } {
  const counts = new Map<string, { theory: number; questions: number }>();
  for (const c of theory) {
    const e = counts.get(c.subj) ?? { theory: 0, questions: 0 };
    e.theory++;
    counts.set(c.subj, e);
  }
  for (const c of questions) {
    const e = counts.get(c.subj) ?? { theory: 0, questions: 0 };
    e.questions++;
    counts.set(c.subj, e);
  }
  const order: string[] = [];
  for (let k = 0; k < ROTATION.length; k++) {
    const s = ROTATION[(firstIdx + k) % Math.max(1, ROTATION.length)];
    if (s && counts.has(s)) order.push(s);
  }
  for (const key of counts.keys()) if (!order.includes(key)) order.push(key);
  const subjects = order.map((key) => {
    const e = counts.get(key) ?? { theory: 0, questions: 0 };
    return {
      key,
      name: SUBJ_TOTALS[key]?.name ?? key,
      theory: e.theory,
      questions: e.questions,
    };
  });
  let dominant = subjects[0];
  for (const s of subjects) {
    if (!dominant || s.theory + s.questions > dominant.theory + dominant.questions) {
      dominant = s;
    }
  }
  const subj = dominant?.key ?? "";
  const subjName = dominant?.name ?? "";
  // The Unclassified bucket (PYQs the classifier never placed) rides
  // along in the plan but is not one of the 16 subjects — the label
  // names it separately so subject counts never contradict the
  // cover's "All 16 subjects".
  const named = subjects.filter((s) => s.key !== "Unclassified");
  const hasUnclassified = named.length !== subjects.length;
  const subjLabel =
    subjects.length <= 1
      ? subjName
      : subj === "Unclassified"
        ? `Unclassified + ${named.length} more subject${named.length === 1 ? "" : "s"}`
        : `${subjName} + ${Math.max(0, named.length - 1)} more subject${named.length - 1 === 1 ? "" : "s"}${hasUnclassified ? " + Unclassified" : ""}`;
  return { subj, subjName, subjLabel, subjects };
}

/** How a day's subject mix reads as a count: "16 subjects", or
 *  "16 subjects + Unclassified" when the unclassified PYQs are in
 *  the set — consistent with the cover's "All 16 subjects". */
export function daySubjectCountLabel(day: PlanDay): string {
  const named = day.subjects.filter((s) => s.key !== "Unclassified").length;
  const hasUnclassified = named !== day.subjects.length;
  if (named === 0) return hasUnclassified ? "Unclassified only" : "no subjects";
  return `${named} subject${named === 1 ? "" : "s"}${hasUnclassified ? " + Unclassified" : ""}`;
}

/** Per-subject queues in deck order. */
function queues(cards: Card[]): Map<string, Card[]> {
  const m = new Map<string, Card[]>();
  for (const c of cards) {
    const arr = m.get(c.subj);
    if (arr) arr.push(c);
    else m.set(c.subj, [c]);
  }
  return m;
}

function poolSize(q: Map<string, Card[]>): number {
  let n = 0;
  for (const arr of q.values()) n += arr.length;
  return n;
}

/** Take up to n cards for a day: the focus subject's cards first, then
 *  continue through the rotation (wrapping), unclassified last. */
function take(q: Map<string, Card[]>, focus: string, n: number): Card[] {
  const out: Card[] = [];
  if (n <= 0 || ROTATION.length === 0) return out;
  const fi = Math.max(0, ROTATION.indexOf(focus));
  const order: string[] = [];
  for (let k = 0; k < ROTATION.length; k++) {
    const s = ROTATION[(fi + k) % ROTATION.length];
    if (s) order.push(s);
  }
  for (const key of q.keys()) if (!ROTATION.includes(key)) order.push(key);
  for (const key of order) {
    const arr = q.get(key);
    if (!arr) continue;
    while (arr.length > 0 && out.length < n) {
      const c = arr.shift();
      if (c) out.push(c);
    }
    if (out.length >= n) break;
  }
  return out;
}

/** Lay out `days` consecutive days from `start` under the ORIGINAL
 *  single-round rule; day i's focus subject is
 *  ROTATION[(firstIdx + i) % 16] and each day's quota is what's left
 *  in the pool ÷ days left (rounded up), recomputed as the layout
 *  consumes the queues. Used for past days and the original layout —
 *  the plan those days were actually set under. */
function simulate(
  theoryCards: Card[],
  questionCards: Card[],
  start: Date,
  firstIdx: number,
  days: number,
): PlanDay[] {
  const out: PlanDay[] = [];
  if (ROTATION.length === 0 || days <= 0) return out;
  const tq = queues(theoryCards);
  const qq = queues(questionCards);
  for (let i = 0; i < days; i++) {
    const left = days - i;
    const subj = ROTATION[(firstIdx + i) % ROTATION.length] ?? "";
    const theory = take(tq, subj, Math.ceil(poolSize(tq) / left));
    const questions = take(qq, subj, Math.ceil(poolSize(qq) / left));
    out.push({
      date: addDays(start, i),
      ...mixOf(theory, questions, firstIdx + i),
      minPass: 0,
      maxPass: 0,
      theory,
      questions,
    });
  }
  return out;
}

/* ================= three-round layout (today onward) ================= */

interface PoolEntry {
  card: Card;
  /** Passes already done when the layout was computed. */
  passes: number;
  /** Passes done including the ones this layout has assigned so far —
   *  the pass number of the entry's next draw. */
  doneNow: number;
  /** Passes still to go; decremented as the layout assigns the card. */
  left: number;
  /** Deck order, the stable tiebreak within a subject queue. */
  idx: number;
}

/** Per-subject queues of entries, fewest passes first, deck order
 *  within the same pass count. */
function entryQueues(entries: PoolEntry[]): Map<string, PoolEntry[]> {
  const m = new Map<string, PoolEntry[]>();
  for (const e of entries) {
    const arr = m.get(e.card.subj);
    if (arr) arr.push(e);
    else m.set(e.card.subj, [e]);
  }
  for (const arr of m.values()) arr.sort((a, b) => a.passes - b.passes || a.idx - b.idx);
  return m;
}

function entriesLeft(q: Map<string, PoolEntry[]>): number {
  let n = 0;
  for (const arr of q.values()) for (const e of arr) n += e.left;
  return n;
}

/** Split `quota` across the given buckets in proportion to the
 *  per-bucket weights (largest remainder), capped at each bucket's
 *  drawable entries — every queue entry has passes left, and a card
 *  can be drawn at most once per day, so a bucket can contribute at
 *  most its queue length. Surplus from a capped bucket is
 *  redistributed among the rest (still by weight) until the quota is
 *  placed or every bucket is at its cap. */
function allocateCluster(
  q: Map<string, PoolEntry[]>,
  keys: string[],
  quota: number,
  weights: Map<string, number>,
): Map<string, number> {
  const out = new Map<string, number>();
  let left = quota;
  let active = keys.filter(
    (k) => (q.get(k)?.length ?? 0) > 0 && (weights.get(k) ?? 0) > 0,
  );
  while (left > 0 && active.length > 0) {
    let totW = 0;
    for (const k of active) totW += weights.get(k) ?? 0;
    if (totW <= 0) break;
    const shares = active.map((k) => {
      const exact = (left * (weights.get(k) ?? 0)) / totW;
      const cap = (q.get(k)?.length ?? 0) - (out.get(k) ?? 0);
      return { k, exact, cap, base: Math.min(Math.floor(exact), cap) };
    });
    let given = 0;
    for (const s of shares) given += s.base;
    let rest = left - given;
    const byFrac = [...shares].sort(
      (a, b) => b.exact - Math.floor(b.exact) - (a.exact - Math.floor(a.exact)),
    );
    for (const s of byFrac) {
      if (rest <= 0) break;
      if (s.base < s.cap) {
        s.base++;
        rest--;
      }
    }
    let progressed = false;
    for (const s of shares) {
      if (s.base > 0) {
        out.set(s.k, (out.get(s.k) ?? 0) + s.base);
        left -= s.base;
        progressed = true;
      }
    }
    active = active.filter((k) => (out.get(k) ?? 0) < (q.get(k)?.length ?? 0));
    if (!progressed) break;
  }
  return out;
}

function dayStrOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Draw up to `quota` entries for one day from an EXPLICIT set of
 *  subject buckets — the user's own pick for today via the Daily
 *  subjects dropdowns. The quota is split across the picked buckets
 *  by their passes still left (so a bigger picked subject gets a
 *  bigger share); if the picked buckets cannot fill the quota (one
 *  running dry), the draw spills to the remaining buckets in
 *  rotation order until the quota is met — the day still gets its
 *  full set and the three-round finish stays exact. Drawing rules
 *  are otherwise identical to takeClustered: fewest passes first
 *  within a bucket, at most one pass per card per day. */
function takeCustomClustered(
  q: Map<string, PoolEntry[]>,
  quota: number,
  winKeys: string[],
  order: string[],
  weights: Map<string, number>,
): { entry: PoolEntry; pass: number }[] {
  const out: { entry: PoolEntry; pass: number }[] = [];
  if (quota <= 0 || winKeys.length === 0) return out;
  const alloc = allocateCluster(q, winKeys, quota, weights);
  let total = 0;
  for (const v of alloc.values()) total += v;
  if (total < quota) {
    for (const key of order) {
      if (total >= quota) break;
      const cap = q.get(key)?.length ?? 0;
      const already = alloc.get(key) ?? 0;
      if (already >= cap) continue;
      const takeN = Math.min(cap - already, quota - total);
      if (takeN > 0) {
        alloc.set(key, already + takeN);
        total += takeN;
      }
    }
  }
  const drawOrder = [...winKeys];
  for (const key of order) {
    if (alloc.has(key) && !drawOrder.includes(key)) drawOrder.push(key);
  }
  for (const key of drawOrder) {
    const n = alloc.get(key) ?? 0;
    if (n <= 0) continue;
    const arr = q.get(key);
    if (!arr) continue;
    const drawn = arr.splice(0, n);
    for (const e of drawn) {
      const pass = e.doneNow;
      e.doneNow++;
      e.left--;
      out.push({ entry: e, pass });
      if (e.left > 0) arr.push(e);
    }
  }
  return out;
}

/** Draw up to `quota` entries for one day from the day's subject
 *  focus: PLAN_CLUSTER consecutive buckets in `order` starting at
 *  the day's offset — a single bucket since 2026-11-28, so the
 *  day's rotation subject alone is drawn first. `order` is shared
 *  by the theory and question pools (the 16 subjects in rotation
 *  order, CPM first, then any other bucket — the Unclassified PYQs
 *  — at the end), so both kinds sit in the same focus even where
 *  the rotation wraps. The quota is split across the focus buckets
 *  by the given weights; if the focus cannot fill it (the subject
 *  is finished, or runs short of the quota), the draw keeps walking
 *  forward through the rotation from just past the focus, filling
 *  from each next bucket in turn. Within a bucket, entries are
 *  drawn from the front of its queue (fewest passes first); an
 *  entry is drawn at most once per day, and drawn entries with
 *  passes still left rejoin the end of their bucket's queue for
 *  later days. Returns the drawn entries with the pass number each
 *  one is on. */
function takeClustered(
  q: Map<string, PoolEntry[]>,
  quota: number,
  order: string[],
  firstIdx: number,
  weights: Map<string, number>,
): { entry: PoolEntry; pass: number }[] {
  const out: { entry: PoolEntry; pass: number }[] = [];
  if (quota <= 0 || order.length === 0) return out;
  const start = ((firstIdx % order.length) + order.length) % order.length;
  const winKeys: string[] = [];
  for (let k = 0; k < Math.min(PLAN_CLUSTER, order.length); k++) {
    const key = order[(start + k) % order.length];
    if (key) winKeys.push(key);
  }
  const alloc = allocateCluster(q, winKeys, quota, weights);
  let total = 0;
  for (const v of alloc.values()) total += v;
  if (total < quota) {
    for (let k = PLAN_CLUSTER; k < order.length && total < quota; k++) {
      const key = order[(start + k) % order.length];
      if (!key) continue;
      const takeN = Math.min(q.get(key)?.length ?? 0, quota - total);
      if (takeN > 0) {
        alloc.set(key, (alloc.get(key) ?? 0) + takeN);
        total += takeN;
      }
    }
  }
  const drawOrder = [...winKeys];
  for (let k = PLAN_CLUSTER; k < order.length; k++) {
    const key = order[(start + k) % order.length];
    if (key && alloc.has(key) && !drawOrder.includes(key)) drawOrder.push(key);
  }
  for (const key of drawOrder) {
    const n = alloc.get(key) ?? 0;
    if (n <= 0) continue;
    const arr = q.get(key);
    if (!arr) continue;
    const drawn = arr.splice(0, n);
    for (const e of drawn) {
      const pass = e.doneNow;
      e.doneNow++;
      e.left--;
      out.push({ entry: e, pass });
      if (e.left > 0) arr.push(e);
    }
  }
  return out;
}

/** Lay out `days` consecutive days from `start` under the three-round
 *  rule: each day's quota per kind is the passes still left ÷ days
 *  left (rounded up), recomputed as the layout consumes the pool, and
 *  each day's set is focused on PLAN_CLUSTER subjects — one subject
 *  since 2026-11-28 — the focus starting one bucket further through
 *  the rotation each day, with theory and questions sharing the
 *  day's focus.
 *
 *  When the focus ever spans more than one bucket the quota is
 *  split across it by urgency: a bucket's weight is its passes
 *  still left ÷ the focus days it still has (today included) before
 *  the exam. A plain passes-left split would let the biggest
 *  buckets (Unclassified, SOM) under-drain in their focus days and
 *  dump the residue on the final days; urgency weighting raises a
 *  bucket's share as its remaining focus days run out, so every
 *  bucket drains on schedule and the spill past the focus stays
 *  the rare exception. With the one-subject focus the whole quota
 *  lands on the day's subject, and the spill past it happens only
 *  once that subject cannot fill the quota.
 *
 *  `servedTh` / `servedQ` are the cards already worked today: they
 *  are held out of day 0's draw only (quota unchanged, so their
 *  slots refill with the next cards in line) and rejoin the pool
 *  from day 1 — the dynamic replacement described at the top. */
function simulateRounds(
  theoryEntries: PoolEntry[],
  questionEntries: PoolEntry[],
  start: Date,
  firstIdx: number,
  days: number,
  todayOverride?: string[] | null,
  servedTh?: ReadonlySet<number>,
  servedQ?: ReadonlySet<number>,
): PlanDay[] {
  const out: PlanDay[] = [];
  if (ROTATION.length === 0 || days <= 0) return out;
  const tq = entryQueues(theoryEntries);
  const qq = entryQueues(questionEntries);
  // Dynamic replacement for today (see the header note): entries
  // whose card was already worked today are split out of today's
  // queues, so the day's draw — at the day's unchanged quota — is
  // refilled with the next cards in line instead of re-serving a
  // finished chapter. `heldTh` / `heldQ` are merged back into the
  // queues when day 1 is laid out, with their remaining passes
  // untouched (today's pass is already counted in their `passes`).
  const splitServed = (
    q: Map<string, PoolEntry[]>,
    served: ReadonlySet<number> | undefined,
  ): { drawable: Map<string, PoolEntry[]>; held: Map<string, PoolEntry[]> } => {
    const drawable = new Map<string, PoolEntry[]>();
    const held = new Map<string, PoolEntry[]>();
    for (const [key, arr] of q) {
      if (!served || served.size === 0) {
        drawable.set(key, arr);
        continue;
      }
      const d = arr.filter((e) => !served.has(e.card.id));
      const h = arr.filter((e) => served.has(e.card.id));
      if (d.length > 0) drawable.set(key, d);
      if (h.length > 0) held.set(key, h);
    }
    return { drawable, held };
  };
  // Held-back entries rejoin at the END of their bucket's queue —
  // the same place the draw itself puts a card it has just served —
  // so a chapter finished today is also last in line tomorrow.
  const mergeHeld = (
    cur: Map<string, PoolEntry[]>,
    held: Map<string, PoolEntry[]>,
  ): Map<string, PoolEntry[]> => {
    if (held.size === 0) return cur;
    const merged = new Map(cur);
    for (const [key, h] of held) merged.set(key, [...(merged.get(key) ?? []), ...h]);
    return merged;
  };
  const thSplit = splitServed(tq, servedTh);
  const qSplit = splitServed(qq, servedQ);
  let curTq = thSplit.drawable;
  let curQq = qSplit.drawable;
  let heldTh: Map<string, PoolEntry[]> | null = thSplit.held;
  let heldQ: Map<string, PoolEntry[]> | null = qSplit.held;
  // One bucket order for both pools: the rotation, then any bucket
  // outside it (the Unclassified PYQs) at the end.
  const order: string[] = [...ROTATION];
  for (const key of [...tq.keys(), ...qq.keys()]) {
    if (!order.includes(key)) order.push(key);
  }
  const B = order.length;
  if (B === 0) return out;
  // winLeft[i][p]: how many of the days from offset i onward have
  // bucket position p in their focus (that day included).
  const winLeft: number[][] = Array.from({ length: days + 1 }, () =>
    new Array<number>(B).fill(0),
  );
  for (let i = days - 1; i >= 0; i--) {
    const prev = winLeft[i + 1] as number[];
    const row = winLeft[i] as number[];
    for (let p = 0; p < B; p++) row[p] = prev[p] ?? 0;
    const s = (((firstIdx + i) % B) + B) % B;
    for (let k = 0; k < Math.min(PLAN_CLUSTER, B); k++) {
      const p = (s + k) % B;
      row[p] = (row[p] ?? 0) + 1;
    }
  }
  const weightsFor = (q: Map<string, PoolEntry[]>, i: number): Map<string, number> => {
    const w = new Map<string, number>();
    const row = winLeft[i] as number[];
    for (const [key, arr] of q) {
      let rem = 0;
      for (const e of arr) rem += e.left;
      if (rem <= 0) continue;
      const p = order.indexOf(key);
      const wl = p >= 0 ? Math.max(1, row[p] ?? 1) : 1;
      w.set(key, rem / wl);
    }
    return w;
  };
  // Weights for a custom (user-picked) day: passes still left in
  // each picked bucket — a plain share of what's left, since the
  // urgency table describes the automatic focus days, not this pick.
  const customWeightsFor = (
    q: Map<string, PoolEntry[]>,
    keys: string[],
  ): Map<string, number> => {
    const w = new Map<string, number>();
    for (const key of keys) {
      const arr = q.get(key);
      if (!arr) continue;
      let rem = 0;
      for (const e of arr) rem += e.left;
      if (rem > 0) w.set(key, rem);
    }
    return w;
  };
  for (let i = 0; i < days; i++) {
    // From tomorrow on, the cards held back today rejoin the pool.
    if (i === 1) {
      if (heldTh) {
        curTq = mergeHeld(curTq, heldTh);
        heldTh = null;
      }
      if (heldQ) {
        curQq = mergeHeld(curQq, heldQ);
        heldQ = null;
      }
    }
    const left = days - i;
    const isCustomToday =
      i === 0 && todayOverride != null && todayOverride.length > 0;
    // Only buckets that actually exist in the order can be drawn.
    const customKeys = isCustomToday
      ? (todayOverride as string[]).filter((k) => order.includes(k))
      : [];
    let thDraw: { entry: PoolEntry; pass: number }[];
    let qDraw: { entry: PoolEntry; pass: number }[];
    let mixIdx = firstIdx + i;
    if (isCustomToday && customKeys.length > 0) {
      // Today's quota is read off the FULL queues (held-back cards
      // included): the day keeps its full size, and the slots of
      // chapters already finished today are refilled from the
      // drawable queues — the replacement the user asked for.
      const thQuota = Math.ceil(entriesLeft(tq) / left);
      const qQuota = Math.ceil(entriesLeft(qq) / left);
      thDraw = takeCustomClustered(curTq, thQuota, customKeys, order, customWeightsFor(curTq, customKeys));
      qDraw = takeCustomClustered(curQq, qQuota, customKeys, order, customWeightsFor(curQq, customKeys));
      const firstCustom = order.indexOf(customKeys[0] ?? "");
      if (firstCustom >= 0) mixIdx = firstCustom;
    } else {
      // Same rule on the automatic path: day 0 draws from the
      // drawable queues at the full-pool quota; later days draw
      // from the (restored) queues as before.
      const thQuota = Math.ceil(entriesLeft(i === 0 ? tq : curTq) / left);
      const qQuota = Math.ceil(entriesLeft(i === 0 ? qq : curQq) / left);
      thDraw = takeClustered(
        curTq,
        thQuota,
        order,
        firstIdx + i,
        weightsFor(curTq, i),
      );
      qDraw = takeClustered(
        curQq,
        qQuota,
        order,
        firstIdx + i,
        weightsFor(curQq, i),
      );
    }
    const theory = thDraw.map((d) => d.entry.card);
    const questions = qDraw.map((d) => d.entry.card);
    const passes = [...thDraw, ...qDraw].map((d) => d.pass);
    out.push({
      date: addDays(start, i),
      ...mixOf(theory, questions, mixIdx),
      minPass: passes.length ? Math.min(...passes) : -1,
      maxPass: passes.length ? Math.max(...passes) : -1,
      theory,
      questions,
    });
  }
  return out;
}

export interface PlanModel {
  start: Date;
  today: Date;
  totalDays: number;
  todayIdx: number;
  daysLeft: number;
  past: PlanDay[];
  future: PlanDay[];
  /** Today's laid-out day (null once the exam day is reached).
   *  Its theory/questions are today's STILL-TO-DO set: a card
   *  already worked today has been replaced by the next in line
   *  (see the dynamic-replacement note at the top of this file). */
  todayPlan: PlanDay | null;
  /** Planned-pool cards already worked today (theory read today /
   *  questions marked today) — the work today's set has already
   *  absorbed and replaced. Counts only cards in the planned pool
   *  (theory + PYQ of the deck passed in), never uploaded cards. */
  todayServed: { theory: number; questions: number };
  /** The user's own pick for today's subjects (the Daily subjects
   *  dropdowns), when one is saved for today — today's set is drawn
   *  from these subjects. Null when the automatic focus is in use. */
  todayCustomSubjects: string[] | null;
  readSet: Set<number>;
  markedSet: Set<number>;
  /** Pass accounting over the planned cards (theory + PYQ): the full
   *  three-round workload, how much of it is done, and how many cards
   *  have completed each round. */
  work: {
    total: number;
    done: number;
    left: number;
    thLeft: number;
    qLeft: number;
    /** Cards with at least 1 / 2 / 3 passes. */
    roundDone: [number, number, number];
    cards: number;
  };
}

export function computePlanModel(prog: ProgressData, cards: readonly Card[] = ALL): PlanModel {
  const today = dayStart(new Date());
  let start = dateFromStr(prog.planStart);
  if (Number.isNaN(start.getTime()) || start.getTime() > today.getTime()) start = today;
  start = dayStart(start);
  const totalDays = Math.max(
    0,
    Math.round((dayStart(PLAN_EXAM_DATE).getTime() - start.getTime()) / 86400000),
  );
  const todayIdx = Math.max(0, Math.round((today.getTime() - start.getTime()) / 86400000));
  const daysLeft = Math.max(0, totalDays - todayIdx);

  const readSet = new Set(prog.theoryRead);
  const markedSet = new Set(Object.keys(prog.marks).map(Number));

  const theoryCards = cards.filter((c) => c.kind === "theory");
  const questionCards = cards.filter((c) => c.kind === "pyq");

  // Pass accounting over the planned cards.
  let workDone = 0;
  let thLeft = 0;
  let qLeft = 0;
  const roundDone: [number, number, number] = [0, 0, 0];
  const toEntries = (list: Card[], isTheory: boolean): PoolEntry[] => {
    const out: PoolEntry[] = [];
    list.forEach((card, idx) => {
      const passes = cardPasses(prog, card.id, readSet, markedSet);
      const capped = Math.min(passes, PLAN_ROUNDS);
      workDone += capped;
      const left = PLAN_ROUNDS - capped;
      if (isTheory) thLeft += left;
      else qLeft += left;
      if (passes >= 1) roundDone[0]++;
      if (passes >= 2) roundDone[1]++;
      if (passes >= 3) roundDone[2]++;
      if (left > 0) out.push({ card, passes, doneNow: passes, left, idx });
    });
    return out;
  };
  const theoryEntries = toEntries(theoryCards, true);
  const questionEntries = toEntries(questionCards, false);
  const plannedCards = theoryCards.length + questionCards.length;
  const work = {
    total: plannedCards * PLAN_ROUNDS,
    done: workDone,
    left: thLeft + qLeft,
    thLeft,
    qLeft,
    roundDone,
    cards: plannedCards,
  };

  // The user's own pick for today (Daily subjects dropdowns): it
  // applies only when it was saved for today's date string.
  const todayCustomSubjects: string[] | null =
    prog.dailySubjectsDay === dayStrOf(today) &&
    Array.isArray(prog.dailySubjects) &&
    prog.dailySubjects.length > 0
      ? [...new Set(prog.dailySubjects)]
      : null;

  // What has already been worked today, from the per-day stores:
  // theory read today and questions marked today. These cards are
  // held out of today's draw (and replaced — see simulateRounds),
  // and counted here so the cover's Today figures can show the
  // day's work as done + still-to-do instead of intersecting a set
  // the finished cards have already rolled out of.
  const servedThIds = new Set(prog.today.theoryIds);
  const servedQIds = new Set(Object.keys(prog.todayMarks).map(Number));
  const todayServed = {
    theory: theoryCards.reduce((n, c) => n + (servedThIds.has(c.id) ? 1 : 0), 0),
    questions: questionCards.reduce((n, c) => n + (servedQIds.has(c.id) ? 1 : 0), 0),
  };

  // Past days: the set as first laid out from the plan start, over
  // the full deck, under the original single-round rule; state is
  // read off the saved progress.
  const past =
    todayIdx > 0 ? simulate(theoryCards, questionCards, start, 0, todayIdx) : [];
  // Today onward: the three-round plan over the passes still left,
  // recomputed live from saved progress on every call — anything
  // missed stays in the pool and rolls into the days ahead. When the
  // user picked today's subjects, today's set comes from that pick.
  const future =
    daysLeft > 0
      ? simulateRounds(
          theoryEntries,
          questionEntries,
          today,
          todayIdx,
          daysLeft,
          todayCustomSubjects,
          servedThIds,
          servedQIds,
        )
      : [];
  return {
    start,
    today,
    totalDays,
    todayIdx,
    daysLeft,
    past,
    future,
    todayPlan: future[0] ?? null,
    todayServed,
    todayCustomSubjects,
    readSet,
    markedSet,
    work,
  };
}

/** How much of one laid-out day is already done: theory cards in the
 *  day's set that have been read plus questions already marked. */
export function dayDoneCount(
  day: PlanDay,
  readSet: Set<number>,
  markedSet: Set<number>,
): number {
  let n = 0;
  for (const c of day.theory) if (readSet.has(c.id)) n++;
  for (const c of day.questions) if (markedSet.has(c.id)) n++;
  return n;
}

/** The plan as first laid out from the plan start over the full deck —
 *  the same layout `past` uses in the model — for the WHOLE plan span
 *  (plan start → exam day), under the original single-round rule. The
 *  live layout (today onward) now runs the three-round plan, so
 *  planned-vs-completed figures for PAST days read off this original
 *  layout instead: a past day's planned set stays what it was, and
 *  work done shows up in its completed count via `dayDoneCount`. The
 *  span matters: the simulation spreads the deck over every day of
 *  the plan, so laying out only a few days would inflate each day's
 *  quota. */
export function originalLayout(prog: ProgressData, cards: readonly Card[] = ALL): PlanDay[] {
  const today = dayStart(new Date());
  let start = dateFromStr(prog.planStart);
  if (Number.isNaN(start.getTime()) || start.getTime() > today.getTime()) start = today;
  start = dayStart(start);
  const totalDays = Math.max(
    0,
    Math.round((dayStart(PLAN_EXAM_DATE).getTime() - start.getTime()) / 86400000),
  );
  if (totalDays <= 0) return [];
  return simulate(
    cards.filter((c) => c.kind === "theory"),
    cards.filter((c) => c.kind === "pyq"),
    start,
    0,
    totalDays,
  );
}

/** The current subject: the dominant subject of today's planned set.
 *  Falls back to the rotation subject for today's index when no day
 *  can be laid out (exam reached), so callers always get a key. */
export function currentSubjectKey(prog: ProgressData, cards: readonly Card[] = ALL): string {
  const m = computePlanModel(prog, cards);
  return (
    m.todayPlan?.subj ??
    ROTATION[m.todayIdx % Math.max(1, ROTATION.length)] ??
    "CPM"
  );
}
