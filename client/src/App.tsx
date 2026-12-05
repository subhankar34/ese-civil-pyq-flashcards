// ESE Civil Flashcards — server-backed rebuild.
//
// The deck content is bundled reference data (lib/deck). Everything the
// user does — marks, theory reads, random-question totals, today's
// counters, planner start, doubt history — is loaded from and saved to
// the server through actions, immediately as it happens. (The Vercel
// build starts fresh: there is no legacy localStorage import.)
//
// Offline (lib/offline): the server stays the source of truth, but the
// last payload it returned is also kept on the device. When the server
// can't be reached the deck opens from that snapshot instead of
// refusing to load, mutations made meanwhile queue on the device and
// replay in order on reconnect, and the Notes tab's PDFs can be saved
// onto the device so they open with no connection at all.

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ActionError, api } from "./api";
import {
  loadMutationQueue,
  loadNotesCatalogue,
  loadProgressSnapshot,
  saveMutationQueue,
  saveNotesCatalogue,
  saveProgressSnapshot,
  snapshotForToday,
  type QueuedMutation,
} from "./lib/offline";
import { REDUCED_MOTION } from "./lib/ui";
import { onAccentColor } from "./lib/fluid";
import { ALL, applyTags, uploadedToCard, todayStr, type Card } from "./lib/deck";
import type { CurrentCardContext } from "./lib/agent";
import {
EMPTY_SESSION,
isMultiPalette,
type ClassicSchemePref,
type DesignPref,
type Mark,
type PalettePref,
type PlanRange,
type ProgMetric,
type ProgressApi,
type ProgressData,
type SessionState,
type ThemePref,
} from "./lib/progress";
import { Cover } from "./components/Cover";
import { Study, type StudyCommand } from "./components/Study";
import { RandomView } from "./components/RandomView";
import { ShakyReview } from "./components/ShakyReview";
import { MadeEasyView } from "./components/MadeEasy";
import { NotesView } from "./components/NotesView";
import { DoubtPanel } from "./components/DoubtPanel";
import { UploadPanel } from "./components/UploadPanel";
import "./legacy.css";

type View = "cover" | "app" | "random" | "madeeasy" | "shaky" | "notes";

/** Stamp (or clear) the fluid colour on <html>: the data-fluid
 *  attribute switches legacy.css's derived-token blocks on, the
 *  --fluid-seed custom property carries the user's picked accent,
 *  and --fluid-onacc carries the black/white foreground that
 *  contrasts better on the derived accent (computed for the
 *  currently stamped theme). A colour combination also stamps
 *  data-fluid2 + --fluid-seed2 with the second picked accent, and
 *  legacy.css derives the supporting accents and gradient ends
 *  from it. Clearing removes all of them, and the preset palette
 *  drives the dashboard again. */
function applyFluidDom(accent: string, accent2 = "") {
  const root = document.documentElement;
  if (accent) {
    root.setAttribute("data-fluid", "");
    root.style.setProperty("--fluid-seed", accent);
    root.style.setProperty(
      "--fluid-onacc",
      onAccentColor(accent, root.getAttribute("data-theme") === "dark"),
    );
    if (accent2) {
      root.setAttribute("data-fluid2", "");
      root.style.setProperty("--fluid-seed2", accent2);
    } else {
      root.removeAttribute("data-fluid2");
      root.style.removeProperty("--fluid-seed2");
    }
  } else {
    root.removeAttribute("data-fluid");
    root.removeAttribute("data-fluid2");
    root.style.removeProperty("--fluid-seed");
    root.style.removeProperty("--fluid-seed2");
    root.style.removeProperty("--fluid-onacc");
  }
}

/** Optimistically add one attempt to the per-day attempt-event
 *  aggregates (the accuracy tracker's source); the server resync after
 *  a PYQ mark replaces this with the exact stored figures. */
function bumpEventDay(
  days: { day: string; a: number; c: number }[],
  day: string,
  correct: boolean,
): { day: string; a: number; c: number }[] {
  const i = days.findIndex((d) => d.day === day);
  if (i < 0) return [...days, { day, a: 1, c: correct ? 1 : 0 }];
  return days.map((d, j) =>
    j === i ? { day: d.day, a: d.a + 1, c: d.c + (correct ? 1 : 0) } : d,
  );
}

export function App() {
  const queryClient = useQueryClient();
  const [today] = useState(todayStr);
  // ---- offline support (lib/offline): the last progress payload and
  // notes catalogue the server returned are kept on the device. When
  // the server can't be reached, the deck opens from that snapshot
  // instead of refusing to load, and progress mutations made while
  // unreachable queue on the device and replay in order once the
  // server answers again.
  const [snapshot] = useState(loadProgressSnapshot);
  const [serverLoaded, setServerLoaded] = useState(false);
  const snapshotProg = useMemo(
    () => (snapshot ? snapshotForToday(snapshot, today) : undefined),
    [snapshot, today],
  );
  const progressQuery = useQuery({
    queryKey: ["progress", today],
    // The snapshot primes the query: the deck renders (and its
    // optimistic cache writes land) from the on-device copy straight
    // away, and the fetch below replaces it with the server's state
    // whenever the server answers. A failed fetch simply leaves the
    // snapshot in place.
    initialData: snapshotProg,
    queryFn: async () => {
      const data = await api.getProgress({ today });
      setServerLoaded(true);
      return data;
    },
  });
  const serverProg = progressQuery.data;
  const prog = serverProg;
  // Keep the on-device snapshot at the latest state the user has seen
  // (server loads and this session's optimistic updates alike), so an
  // offline open shows their progress as they left it.
  useEffect(() => {
    if (serverProg) saveProgressSnapshot(today, serverProg);
  }, [serverProg, today]);

  // ---- offline mutation queue: mutations whose server call fails
  // with a network / outcome-unknown error (ActionError status
  // 0) are appended here and replayed in order; a mutation made
  // while the queue is non-empty joins the queue rather than jumping
  // ahead of it, so the server sees the user's actions in the order
  // they made them.
  const [queueBox] = useState<{ items: QueuedMutation[] }>(() => ({
    items: loadMutationQueue(),
  }));
  const [queueLen, setQueueLen] = useState(queueBox.items.length);
  const flushingRef = useRef(false);
  const flushAttemptsRef = useRef(new Map<string, number>());
  const persistQueue = () => {
    saveMutationQueue(queueBox.items);
    setQueueLen(queueBox.items.length);
  };
  const callAction = (name: string, args: Record<string, unknown>): Promise<unknown> => {
    const fn = (api as unknown as Record<string, ((a: Record<string, unknown>) => Promise<unknown>) | undefined>)[name];
    if (!fn) return Promise.reject(new Error(`unknown action ${name}`));
    return fn(args);
  };
  const flushQueue = async (): Promise<boolean> => {
    if (flushingRef.current) return false;
    flushingRef.current = true;
    let flushedAny = false;
    try {
      while (queueBox.items.length > 0) {
        const head = queueBox.items[0];
        if (!head) break;
        try {
          await callAction(head.action, head.args);
          queueBox.items = queueBox.items.slice(1);
          persistQueue();
          flushedAny = true;
          flushAttemptsRef.current.delete(head.action + JSON.stringify(head.args));
        } catch (err) {
          if (err instanceof ActionError && err.status !== 0) {
            // The server answered and refused this one — replaying it
            // will never land, so drop it rather than wedge the queue.
            queueBox.items = queueBox.items.slice(1);
            persistQueue();
            continue;
          }
          // Still unreachable (or the outcome is unknown): stop here
          // and retry on the next flush. An entry that keeps failing
          // across several flushes is dropped so one bad entry can
          // never block everything behind it forever.
          const key = head.action + JSON.stringify(head.args);
          const attempts = (flushAttemptsRef.current.get(key) ?? 0) + 1;
          flushAttemptsRef.current.set(key, attempts);
          if (attempts >= 4) {
            queueBox.items = queueBox.items.slice(1);
            persistQueue();
            continue;
          }
          break;
        }
      }
    } finally {
      flushingRef.current = false;
    }
    return flushedAny;
  };
  /** Send one progress mutation: straight to the server when it
   *  answers; onto the offline queue when it doesn't. `after` runs
   *  once the mutation has reached the server (immediately, or when
   *  the queue flush carries it) — with the action's result on a
   *  direct send, undefined after a queued flush. */
  const sendMutation = (
    action: string,
    args: Record<string, unknown>,
    after?: (result: unknown) => void,
  ) => {
    if (queueBox.items.length > 0) {
      queueBox.items = [...queueBox.items, { action, args }];
      persistQueue();
      void flushQueue().then((flushed) => {
        if (flushed) after?.(undefined);
      });
      return;
    }
    void callAction(action, args)
      .then((result) => after?.(result))
      .catch((err: unknown) => {
        if (err instanceof ActionError && err.status !== 0) {
          // A real refusal from the server: resync so the optimistic
          // state corrects itself, exactly as the deck always did.
          void queryClient.invalidateQueries({ queryKey: ["progress"] });
          return;
        }
        queueBox.items = [...queueBox.items, { action, args }];
        persistQueue();
      });
  };
  // Replay the queue as soon as the server proves reachable (the
  // first successful progress load), and whenever the browser
  // reports the connection back.
  useEffect(() => {
    if (!serverLoaded) return;
    void flushQueue().then((flushed) => {
      if (flushed) void queryClient.invalidateQueries({ queryKey: ["progress"] });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverLoaded]);
  const [online, setOnline] = useState<boolean>(
    () => typeof navigator === "undefined" || navigator.onLine,
  );
  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      void flushQueue().then((flushed) => {
        void queryClient.invalidateQueries();
        if (flushed) void queryClient.invalidateQueries({ queryKey: ["progress"] });
      });
    };
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryClient]);

  // ---- uploaded cards (own section; never counted in the core deck)
  const uploadedQuery = useQuery({
    queryKey: ["uploaded"],
    queryFn: () => api.getUploaded({}),
  });
  const uploadedCards = useMemo(
    () => (uploadedQuery.data?.cards ?? []).map(uploadedToCard),
    [uploadedQuery.data],
  );
  const uploadedNotes = uploadedQuery.data?.notes ?? [];
  const uploadedFiles = uploadedQuery.data?.files ?? [];
  // The core deck with the user's own subject tags applied over it:
  // a question they re-tagged in the Questions tab carries its
  // corrected subject everywhere (Study filters, cover progress,
  // daywise planner). Before progress loads this is the plain deck.
  const coreCards = useMemo(
    () => (prog ? applyTags(ALL, prog.tags) : ALL),
    [prog],
  );
  const mergedCards = useMemo(() => [...coreCards, ...uploadedCards], [coreCards, uploadedCards]);
  const [uploadOpen, setUploadOpen] = useState(false);

  // ---- Made Easy re-attempt section (own tables; seeded once from the
  // extraction, questions and answers only — no solutions)
  const meHomeQuery = useQuery({
    queryKey: ["me-home"],
    queryFn: () => api.meHome({}),
  });
  const meSeedRef = useRef(false);
  useEffect(() => {
    if (!meHomeQuery.data || meHomeQuery.data.seeded || meSeedRef.current) return;
    meSeedRef.current = true;
    void api
      .meSeed({})
      .then(() => void queryClient.invalidateQueries({ queryKey: ["me-home"] }))
      .catch(() => {
        meSeedRef.current = false;
      });
  }, [meHomeQuery.data, queryClient]);
  // ---- Notes tab: the user's 16 subject PDFs (own tables + blobs;
  // seeded once from their uploaded files by notesSeed, like the
  // Made Easy section's auto-seed above)
  const notesHomeQuery = useQuery({
    queryKey: ["notes-home"],
    queryFn: () => api.notesHome({}),
  });
  // The notes catalogue is cached on the device like the progress
  // snapshot, so the Notes tab still lists every PDF offline (the
  // PDFs saved for offline reading then open from their device
  // copies; the cached blob URLs only serve not-yet-saved PDFs).
  const [catalogueSnapshot] = useState(loadNotesCatalogue);
  useEffect(() => {
    const notes = notesHomeQuery.data?.notes;
    if (notes && notes.length > 0) saveNotesCatalogue(notes);
  }, [notesHomeQuery.data]);
  const notesForView = notesHomeQuery.data?.notes ?? catalogueSnapshot ?? undefined;
  const [notesSeeding, setNotesSeeding] = useState(false);
  const [notesSeedMissing, setNotesSeedMissing] = useState<string[]>([]);
  const notesSeedRef = useRef(false);
  const runNotesSeed = () => {
    setNotesSeeding(true);
    void api
      .notesSeed({})
      .then((r) => {
        setNotesSeedMissing(r.missing);
        return queryClient.invalidateQueries({ queryKey: ["notes-home"] });
      })
      .catch(() => {
        notesSeedRef.current = false;
      })
      .finally(() => setNotesSeeding(false));
  };
  useEffect(() => {
    if (!notesHomeQuery.data || notesHomeQuery.data.seeded || notesSeedRef.current) return;
    notesSeedRef.current = true;
    runNotesSeed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notesHomeQuery.data, queryClient]);

  const meInProgress = (meHomeQuery.data?.tests ?? []).some((t) => t.inProgressAttemptId != null);

  const [view, setView] = useState<View>("cover");
  const [session, setSession] = useState<SessionState>(EMPTY_SESSION);
  const [rqSess, setRqSess] = useState({ a: 0, c: 0 });
  const [command, setCommand] = useState<{ cmd: StudyCommand; nonce: number } | null>(null);
  const [doubtOpen, setDoubtOpen] = useState(false);
  // True while a timed Made Easy attempt is on screen: the floating
  // assistant widget steps aside there so it can never cover the
  // attempt's sticky action bar.
  const [meAttemptLive, setMeAttemptLive] = useState(false);
  const [doubtPrefill, setDoubtPrefill] = useState("");
  const [doubtNonce, setDoubtNonce] = useState(0);
  // The card the assistant was opened from, if any — sent with the
  // agentChat request so the assistant can act on "this card".
  const [doubtCard, setDoubtCard] = useState<CurrentCardContext | null>(null);
  const nonceRef = useRef(0);

  // ---- focus guard state: the leave counter itself is server state
  // (recordLeave via the progress API); this block owns only the live
  // machinery for it — the running break (leaves are not counted
  // while one runs) and the current absence, so a leave during a
  // break is registered when the break ends while the user is still
  // away. There is no return countdown and no alert sound on this
  // build (the 5-minute rule was removed for the Vercel site).
  const guardRef = useRef({ breakUntil: 0 });
  const apiRef = useRef<ProgressApi | null>(null);
  const awayRef = useRef<{ phase: "break" | "plain"; timer: number | null } | null>(null);
  const lastLeaveRef = useRef(0);
  // Ticks once a second while a break runs, so the floating break
  // chip's countdown reads live.
  const [, setBreakTick] = useState(0);

  // ---- colour theme: the saved choice (light / dark / system) lives in
  // server progress; "system" (and the brief pre-load moment) follows the
  // device preference. The effective theme is stamped on <html> as
  // data-theme, and legacy.css keys both palettes off it.
  const [systemDark, setSystemDark] = useState<boolean>(
    () =>
      typeof window !== "undefined" &&
      !!window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const themePref: ThemePref = prog?.theme ?? "system";
  const effectiveTheme: "light" | "dark" =
    themePref === "system" ? (systemDark ? "dark" : "light") : themePref;
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", effectiveTheme);
  }, [effectiveTheme]);

  // ---- visual design: classic bento vs the dashboard skin. Saved
  // server-side with progress like the theme; stamped on <html> as
  // data-design and legacy.css keys the dashboard skin off it. Purely
  // presentational — switching never touches marks or counters.
  const designPref: DesignPref = prog?.design ?? "classic";
  useEffect(() => {
    document.documentElement.setAttribute("data-design", designPref);
  }, [designPref]);

  // ---- dashboard colour palette: one of the ten frosted-glass
  // palettes from the build prompt, saved server-side with progress
  // like the theme and design; stamped on <html> as data-palette and
  // legacy.css keys the dashboard's per-palette light/dark tokens off
  // it. The four multi-colour palettes also set data-multi, which the
  // prompt's multi-colour rules (dot cycling, coverage rows, chart
  // accents) key off. Purely presentational.
  const palettePref: PalettePref = prog?.palette ?? "spectrum";
  // ---- fluid colour: one freely picked accent that replaces the
  // preset palette while set — or a combination of two, the second
  // seed driving the supporting accents and gradient ends. The
  // seed(s) are stamped on <html> as data-fluid (+ data-fluid2) +
  // --fluid-seed (--fluid-seed2) and legacy.css derives the whole
  // dashboard from them (OKLCH relative colours). A fluid colour
  // is inherently multi-colour (its supporting accents are
  // analogous hues, or the picked second colour), so it also sets
  // data-multi. Purely presentational.
  const fluidAccent: string = prog?.fluidAccent ?? "";
  const fluidAccent2: string = prog?.fluidAccent2 ?? "";
  const fluidRecents: string[] = prog?.fluidRecents ?? [];
  useEffect(() => {
    document.documentElement.setAttribute("data-palette", palettePref);
    if (fluidAccent || isMultiPalette(palettePref)) {
      document.documentElement.setAttribute("data-multi", "");
    } else {
      document.documentElement.removeAttribute("data-multi");
    }
  }, [palettePref, fluidAccent]);
  useEffect(() => {
    applyFluidDom(fluidAccent, fluidAccent2);
  }, [fluidAccent, fluidAccent2, effectiveTheme]);

  // ---- classic colour scheme: the Classic design's own colour
  // options, separate from the Dashboard palettes above. Saved
  // server-side with progress like the palette; stamped on <html> as
  // data-cscheme and legacy.css keys the Classic token remaps off
  // it. Purely presentational.
  const cschemePref: ClassicSchemePref = prog?.cscheme ?? "spectrum";
  useEffect(() => {
    document.documentElement.setAttribute("data-cscheme", cschemePref);
  }, [cschemePref]);

  const progressApi = useMemo<ProgressApi | null>(() => {
    if (!prog) return null;
    const setCache = (fn: (p: ProgressData) => ProgressData) =>
      queryClient.setQueryData<ProgressData>(["progress", today], (old) => (old ? fn(old) : old));
    const resync = () => void queryClient.invalidateQueries({ queryKey: ["progress"] });

    // Whole-page crossfade for theme / palette switches in the
    // Dashboard design: run the state change inside a view transition
    // (flushSync so the new data-theme / data-palette attributes are
    // committed before the transition snapshots the new state).
    // Browsers without startViewTransition — and reduced-motion
    // users — get the instant change, exactly as before.
    const crossfade = (update: () => void) => {
      const doc = document as Document & {
        startViewTransition?: (cb: () => void) => { finished: Promise<unknown> };
      };
      if (prog.design !== "dashboard" || REDUCED_MOTION || typeof doc.startViewTransition !== "function") {
        update();
        return;
      }
      try {
        const vt = doc.startViewTransition(() => flushSync(update));
        vt.finished.catch(() => { /* a skipped transition is fine */ });
      } catch {
        update();
      }
    };

    return {
      prog,
      setTheme: (theme: ThemePref) => {
        crossfade(() => {
          setCache((p) => ({ ...p, theme }));
          const eff =
            theme === "system"
              ? window.matchMedia("(prefers-color-scheme: dark)").matches
                ? "dark"
                : "light"
              : theme;
          document.documentElement.setAttribute("data-theme", eff);
        });
        sendMutation("setTheme", { theme });
      },
      setDesign: (design: DesignPref) => {
        setCache((p) => ({ ...p, design }));
        sendMutation("setDesign", { design });
      },
      setPalette: (palette: PalettePref) => {
        crossfade(() => {
          setCache((p) => ({ ...p, palette }));
          document.documentElement.setAttribute("data-palette", palette);
          if (isMultiPalette(palette)) {
            document.documentElement.setAttribute("data-multi", "");
          } else {
            document.documentElement.removeAttribute("data-multi");
          }
        });
        sendMutation("setPalette", { palette });
      },
      setFluidColor: (accent: string, accent2 = "") => {
        const second = accent ? accent2 : "";
        crossfade(() => {
          setCache((p) => ({
            ...p,
            fluidAccent: accent,
            fluidAccent2: second,
            fluidRecents: accent
              ? [
                  accent,
                  ...(second && second !== accent ? [second] : []),
                  ...p.fluidRecents.filter((r) => r !== accent && r !== second),
                ].slice(0, 8)
              : p.fluidRecents,
          }));
          applyFluidDom(accent, second);
        });
        sendMutation("setFluidColor", { accent, accent2: second });
      },
      previewFluidColor: (pair: { accent: string; accent2: string } | null) => {
        if (pair) applyFluidDom(pair.accent, pair.accent2);
        else applyFluidDom(prog.fluidAccent, prog.fluidAccent2);
      },
      setCscheme: (cscheme: ClassicSchemePref) => {
        setCache((p) => ({ ...p, cscheme }));
        sendMutation("setCscheme", { cscheme });
      },
      setPlanRange: (planRange: PlanRange) => {
        setCache((p) => ({ ...p, planRange }));
        sendMutation("setPlanRange", { planRange });
      },
      setProgMetric: (progMetric: ProgMetric) => {
        setCache((p) => ({ ...p, progMetric }));
        sendMutation("setProgMetric", { progMetric });
      },
      setWebAccess: (on: boolean) => {
        setCache((p) => ({ ...p, webAccess: on }));
        sendMutation("setWebAccess", { on });
      },
      setDailySubjects: (day: string, subjects: string[]) => {
        const deduped = [...new Set(subjects)];
        setCache((p) => ({ ...p, dailySubjects: deduped, dailySubjectsDay: day }));
        sendMutation("setDailySubjects", { day, subjects: deduped });
      },
      markCard: (card: Card, mark: Mark) => {
        const isTheoryCard =
          card.kind === "theory" || (card.kind === "uploaded" && card.uplKind === "theory");
        setSession((s) => ({
          marks: { ...s.marks, [card.id]: mark },
          seq: [...s.seq, mark],
          seen: { ...s.seen, [card.id]: true },
        }));
        setCache((p) => {
          const marks = { ...p.marks, [String(card.id)]: mark };
          const todayMarks = { ...p.todayMarks, [String(card.id)]: mark };
          // Three-round planner: working a card on a day it hasn't
          // been worked yet is one more pass over it. The server
          // recounts passes from the per-day stores on the next load;
          // this keeps the plan right within the visit.
          const workedToday = isTheoryCard
            ? p.today.theoryIds.includes(card.id)
            : p.today.questionIds.includes(card.id);
          const passes = workedToday
            ? p.passes
            : { ...p.passes, [String(card.id)]: (p.passes[String(card.id)] ?? 0) + 1 };
          if (isTheoryCard) {
            return {
              ...p,
              marks,
              todayMarks,
              passes,
              theoryRead: p.theoryRead.includes(card.id) ? p.theoryRead : [...p.theoryRead, card.id],
              today: {
                ...p.today,
                theoryIds: p.today.theoryIds.includes(card.id)
                  ? p.today.theoryIds
                  : [...p.today.theoryIds, card.id],
              },
            };
          }
          return {
            ...p,
            marks,
            todayMarks,
            passes,
            attemptEventDays:
              card.kind === "pyq"
                ? bumpEventDay(p.attemptEventDays, today, mark === "got")
                : p.attemptEventDays,
            attemptEventDaysPyq:
              card.kind === "pyq"
                ? bumpEventDay(p.attemptEventDaysPyq ?? [], today, mark === "got")
                : (p.attemptEventDaysPyq ?? []),
            attemptEventDaysRandom: p.attemptEventDaysRandom ?? [],
            today: {
              ...p.today,
              questionIds: p.today.questionIds.includes(card.id)
                ? p.today.questionIds
                : [...p.today.questionIds, card.id],
            },
          };
        });
        const isAttempt = card.kind === "pyq";
        sendMutation(
          "setMark",
          { cardId: card.id, mark, day: today, isTheory: isTheoryCard, attempt: isAttempt },
          // The day's attempt aggregates live only on the server (a
          // re-mark can flip a verdict without changing the counts),
          // so once the mark has reached the server, pull the exact
          // figures back for the daily meter and the accuracy tracker.
          isAttempt ? () => resync() : undefined,
        );
      },
      setCardTag: (cardId: number, subj: string | null) => {
        setCache((p) => {
          const tags = { ...p.tags };
          if (subj === null) delete tags[String(cardId)];
          else tags[String(cardId)] = subj;
          return { ...p, tags };
        });
        sendMutation("setCardTag", { cardId, subj });
      },
      noteTheoryRead: (cardId: number) => {
        if (prog.theoryRead.includes(cardId) && prog.today.theoryIds.includes(cardId)) return;
        setCache((p) => ({
          ...p,
          theoryRead: p.theoryRead.includes(cardId) ? p.theoryRead : [...p.theoryRead, cardId],
          // A theory read on a new day is another pass (see markCard).
          passes: p.today.theoryIds.includes(cardId)
            ? p.passes
            : { ...p.passes, [String(cardId)]: (p.passes[String(cardId)] ?? 0) + 1 },
          today: {
            ...p.today,
            theoryIds: p.today.theoryIds.includes(cardId)
              ? p.today.theoryIds
              : [...p.today.theoryIds, cardId],
          },
        }));
        sendMutation("markTheoryRead", { cardId, day: today });
      },
      recordRandom: (correct: boolean) => {
        setRqSess((s) => ({ a: s.a + 1, c: s.c + (correct ? 1 : 0) }));
        setCache((p) => ({
          ...p,
          rand: { a: p.rand.a + 1, c: p.rand.c + (correct ? 1 : 0) },
          attemptEventDays: bumpEventDay(p.attemptEventDays, today, correct),
          attemptEventDaysPyq: p.attemptEventDaysPyq ?? [],
          attemptEventDaysRandom: bumpEventDay(p.attemptEventDaysRandom ?? [], today, correct),
          today: {
            ...p.today,
            randAnswered: p.today.randAnswered + 1,
            randCorrect: p.today.randCorrect + (correct ? 1 : 0),
          },
        }));
        sendMutation("recordRandom", { correct, day: today });
      },
      addDoubtTurn: (userText: string, answerHtml: string) => {
        setCache((p) => ({
          ...p,
          doubts: [...p.doubts, { r: "u" as const, t: userText }, { r: "a" as const, h: answerHtml }].slice(-40),
        }));
        sendMutation("saveDoubtTurn", { userText, answerHtml });
      },
      clearDoubts: () => {
        setCache((p) => ({ ...p, doubts: [] }));
        sendMutation("clearDoubts", {});
      },
      recordLeave: (day: string) => {
        setCache((p) => ({
          ...p,
          leavesToday: p.leavesToday + 1,
          leavesWeek: p.leavesWeek + 1,
          leavesWeekDays: p.leavesWeekDays.map((d) =>
            d.day === day ? { ...d, count: d.count + 1 } : d,
          ),
        }));
        sendMutation("recordLeave", { day }, (result) => {
          // A direct send returns the server's exact counts; a queued
          // flush passes nothing and the next progress load corrects
          // the optimistic counts instead.
          const r = result as
            | { leavesToday: number; leavesWeek: number; leavesWeekDays: ProgressData["leavesWeekDays"] }
            | undefined;
          if (r) {
            setCache((p) => ({
              ...p,
              leavesToday: r.leavesToday,
              leavesWeek: r.leavesWeek,
              leavesWeekDays: r.leavesWeekDays,
            }));
          }
        });
      },
      startBreak: (minutes: number) => {
        // The optimistic value is computed on the device's own clock —
        // the same clock the countdown compares against — so it stays
        // authoritative for display; the server's stored end time only
        // takes over on a fresh load (getProgress) or a failed save.
        setCache((p) => ({ ...p, breakUntil: Date.now() + minutes * 60000 }));
        sendMutation("startBreak", { minutes });
      },
      endBreak: () => {
        setCache((p) => ({ ...p, breakUntil: 0 }));
        sendMutation("endBreak", {}, (result) => {
          const r = result as { breakUntil: number } | undefined;
          if (r) setCache((p) => ({ ...p, breakUntil: r.breakUntil }));
        });
      },
    };
  }, [prog, queryClient, today]);

  // ---- focus guard: keep the running break in a ref the visibility
  // listeners read, and keep the latest progress API within their reach.
  const breakUntilVal = prog?.breakUntil ?? 0;
  useEffect(() => {
    guardRef.current = { breakUntil: breakUntilVal };
  }, [breakUntilVal]);
  useEffect(() => {
    apiRef.current = progressApi;
  }, [progressApi]);
  useEffect(() => {
    if (!breakUntilVal) return;
    const iv = setInterval(() => setBreakTick((t) => t + 1), 1000);
    return () => clearInterval(iv);
  }, [breakUntilVal]);

  // ---- focus guard listeners: a "leave" is the page becoming hidden
  // (tab switch, app switch, minimise) or closing (pagehide). Every
  // leave outside a break registers on the counter — nothing else
  // happens: there is no return countdown and no alert sound.
  // A leave during a break registers nothing — unless the break ends
  // while the user is still away, when the absence becomes a normal
  // counted leave from that moment.
  useEffect(() => {
    const registerLeave = () => {
      apiRef.current?.recordLeave(todayStr());
    };
    const onLeave = () => {
      const now = Date.now();
      if (awayRef.current) return;
      if (now - lastLeaveRef.current < 1500) return;
      lastLeaveRef.current = now;
      const breakUntil = guardRef.current.breakUntil;
      awayRef.current = { phase: "plain", timer: null };
      if (breakUntil > now) {
        awayRef.current.phase = "break";
        awayRef.current.timer = window.setTimeout(() => {
          const a = awayRef.current;
          if (!a || a.phase !== "break") return;
          registerLeave();
        }, breakUntil - now);
        return;
      }
      registerLeave();
    };
    const onReturn = () => {
      // The anti-double-fire window exists only to merge one
      // departure's hidden + pagehide pair; a return ends it, so a
      // quick leave-return-leave still counts both leaves.
      lastLeaveRef.current = 0;
      const a = awayRef.current;
      if (a) {
        awayRef.current = null;
        if (a.timer) window.clearTimeout(a.timer);
      }
    };
    const onVis = () => {
      if (document.hidden) onLeave();
      else onReturn();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", onLeave);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", onLeave);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The hard error screen is only for a failed load with no
  // on-device snapshot to fall back to: with a snapshot, the deck
  // opens offline from the saved copy (see lib/offline).
  if (progressQuery.isError && !prog) {
    return (
      <div className="wrap">
        <div className="empty" style={{ marginTop: "16vh" }}>
          <b>Couldn't load your saved progress.</b>
          <br />
          The deck can't open without it — check your connection and try again.
          <div style={{ marginTop: 14 }}>
            <button className="btn primary" type="button" onClick={() => void progressQuery.refetch()}>
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  if ((progressQuery.isPending && !prog) || !progressApi) {
    return (
      <div className="wrap">
        <div style={{ padding: "18vh 0", textAlign: "center" }}>
          <div
            style={{
              fontFamily: "var(--sans)",
              fontWeight: 600,
              letterSpacing: "-0.03em",
              fontSize: "clamp(2rem,9vw,3.4rem)",
              lineHeight: 1.02,
              color: "var(--ink)",
            }}
          >
            Loading
            <br />
            the deck…
          </div>
          <p style={{ color: "var(--ink-dim)", marginTop: 14 }}>
            Fetching your saved progress from the server.
          </p>
        </div>
      </div>
    );
  }

  const sendCommand = (cmd: StudyCommand) => {
    nonceRef.current += 1;
    setCommand({ cmd, nonce: nonceRef.current });
    setView("app");
  };
  const openDoubt = (prefill: string, card?: CurrentCardContext) => {
    setDoubtPrefill(prefill);
    setDoubtCard(card ?? null);
    setDoubtNonce((n) => n + 1);
    setDoubtOpen(true);
  };

  // Offline strip: shown while the deck is running from the
  // on-device snapshot (no connection, or the server hasn't answered
  // yet after a failed load) and while saved changes are still
  // waiting to sync.
  const offlineNow = !online || (progressQuery.isError && !serverLoaded);
  const showOfflineStrip = offlineNow || queueLen > 0;

  return (
    <>
      <div className={`wrap mode-${view}`}>
        {showOfflineStrip && (
          <div className="offline-strip" role="status">
            {offlineNow ? (
              <>
                <b>You're offline.</b> The deck is running from the copy saved on this
                device — study as usual, and anything you mark is kept here and syncs
                itself when you're back online. Notes PDFs you've saved for offline
                reading (in the Notes tab) open as usual.
              </>
            ) : (
              <>
                <b>Back online.</b> {queueLen} saved change{queueLen === 1 ? "" : "s"}{" "}
                still syncing to your saved progress…
              </>
            )}
          </div>
        )}
        {view === "cover" && (
          <Cover
            api={progressApi}
            themePref={themePref}
            designPref={designPref}
            palettePref={palettePref}
            cschemePref={cschemePref}
            fluidAccent={fluidAccent}
            fluidAccent2={fluidAccent2}
            fluidRecents={fluidRecents}
            session={session}
            rqSess={rqSess}
            cards={coreCards}
            uploadedCards={uploadedCards}
            onTheory={() => sendCommand({ kind: "preset", preset: "theory" })}
            onQuestions={() => sendCommand({ kind: "preset", preset: "pyq" })}
            onRandom={() => setView("random")}
            onShaky={() => setView("shaky")}
            onBrowse={() => sendCommand({ kind: "browse" })}
            onBrowseCategory={(preset) => sendCommand({ kind: "browsePreset", preset })}
            onSubjectBlock={(k) => sendCommand({ kind: "preset", preset: "subj:" + k })}
            onAsk={() => openDoubt("")}
            onUpload={() => setUploadOpen(true)}
            onUploaded={() => sendCommand({ kind: "preset", preset: "uploaded" })}
            onDaySet={(ids, label) => sendCommand({ kind: "set", ids, label })}
            onMadeEasy={() => setView("madeeasy")}
            onNotes={() => setView("notes")}
            notesCount={notesHomeQuery.data?.notes.length ?? 0}
            notesPages={(notesHomeQuery.data?.notes ?? []).reduce((s, n) => s + n.pages, 0)}
            meInProgress={meInProgress}
          />
        )}
        <div hidden={view !== "app"}>
          <Study
            api={progressApi}
            designPref={designPref}
            palettePref={palettePref}
            cschemePref={cschemePref}
            session={session}
            active={view === "app"}
            command={command}
            cards={mergedCards}
            onCover={() => setView("cover")}
            onAsk={openDoubt}
            onUpload={() => setUploadOpen(true)}
            onSeen={(id) =>
              setSession((s) => (s.seen[id] ? s : { ...s, seen: { ...s.seen, [id]: true } }))
            }
            onResetSession={() => setSession(EMPTY_SESSION)}
          />
        </div>
        <div hidden={view !== "random"}>
          <RandomView
            api={progressApi}
            designPref={designPref}
            palettePref={palettePref}
            cschemePref={cschemePref}
            fluidAccent={fluidAccent}
            fluidAccent2={fluidAccent2}
            fluidRecents={fluidRecents}
            rqSess={rqSess}
            uploadedCards={uploadedCards}
            onCover={() => setView("cover")}
          />
        </div>
        <div hidden={view !== "shaky"}>
          <ShakyReview
            api={progressApi}
            designPref={designPref}
            palettePref={palettePref}
            cschemePref={cschemePref}
            fluidAccent={fluidAccent}
            fluidAccent2={fluidAccent2}
            fluidRecents={fluidRecents}
            active={view === "shaky"}
            cards={mergedCards}
            uploadedCards={uploadedCards}
            onCover={() => setView("cover")}
          />
        </div>
        <div hidden={view !== "notes"}>
          <NotesView
            api={progressApi}
            designPref={designPref}
            cschemePref={cschemePref}
            fluidAccent={fluidAccent}
            fluidAccent2={fluidAccent2}
            fluidRecents={fluidRecents}
            notes={notesForView}
            notesLoading={notesHomeQuery.isPending && !catalogueSnapshot}
            seeding={notesSeeding}
            seedMissing={notesSeedMissing}
            onRetrySeed={() => {
              notesSeedRef.current = true;
              runNotesSeed();
            }}
            onCover={() => setView("cover")}
          />
        </div>
        <div hidden={view !== "madeeasy"}>
          <MadeEasyView
            home={meHomeQuery.data}
            homeLoading={meHomeQuery.isPending}
            designPref={designPref}
            cschemePref={cschemePref}
            fluidAccent={fluidAccent}
            fluidAccent2={fluidAccent2}
            fluidRecents={fluidRecents}
            onCscheme={progressApi.setCscheme}
            onFluidColor={progressApi.setFluidColor}
            onPreviewFluidColor={progressApi.previewFluidColor}
            onCover={() => setView("cover")}
            onAttemptActive={setMeAttemptLive}
          />
        </div>
      </div>
      {/* Break chip: while a break runs it stays visible on every view
          with the time left and an early end — the counter is paused
          for exactly this long. */}
      {breakUntilVal - Date.now() > 0 && (
        <div className="break-chip" role="status">
          <span className="break-chip-main">
            <span className="break-chip-t">
              On a break · {Math.floor((breakUntilVal - Date.now()) / 60000)}:
              {String(Math.floor((breakUntilVal - Date.now()) / 1000) % 60).padStart(2, "0")} left
            </span>
            <span className="break-chip-s">Leaves aren't counted</span>
          </span>
          <button type="button" onClick={() => progressApi.endBreak()}>
            End break
          </button>
        </div>
      )}
      {/* AI assistant floating widget: the assistant's entry point on
          every page (cover, Study, Random Questions, Made Easy), so it
          is reachable wherever the user is. It steps aside while the
          assistant or upload sheet is open and during a live Made Easy
          attempt, whose sticky action bar owns the bottom edge. */}
      {!doubtOpen && !uploadOpen && !meAttemptLive && (
        <button
          type="button"
          className="ai-fab"
          aria-label="Ask the AI assistant — answers doubts and generates questions from your notes"
          onClick={() => openDoubt("")}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
            <path d="M12 2.5 13.9 8.6 20 10.5 13.9 12.4 12 18.5 10.1 12.4 4 10.5 10.1 8.6Z" />
            <path d="M18.6 15.4 19.4 18 22 18.8 19.4 19.6 18.6 22.2 17.8 19.6 15.2 18.8 17.8 18Z" />
            <path d="M5.2 15.2 5.8 17.2 7.8 17.8 5.8 18.4 5.2 20.4 4.6 18.4 2.6 17.8 4.6 17.2Z" />
          </svg>
          <span className="ai-fab-label">Ask AI</span>
        </button>
      )}
      <DoubtPanel
        api={progressApi}
        open={doubtOpen}
        prefill={doubtPrefill}
        prefillNonce={doubtNonce}
        currentCard={doubtCard}
        uploadedCards={uploadedCards}
        uploadedNotes={uploadedNotes}
        onClose={() => setDoubtOpen(false)}
        onOpenCard={(id) => {
          setDoubtOpen(false);
          sendCommand({ kind: "card", id });
        }}
      />
      <UploadPanel
        open={uploadOpen}
        files={uploadedFiles}
        onClose={() => setUploadOpen(false)}
        onAdded={() => undefined}
      />
    </>
  );
}
