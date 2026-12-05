// Notes tab: the user's full notes set — the 16 subject PDFs they
// uploaded (458 pages) — listed in one place, each opening in the
// in-app PDF reader (the local PdfViewer component renders the stored
// bytes page by page; the raw blob URL is never navigated to). The catalogue and
// the PDF bytes live on the server (notes_pdfs + Blob storage, seeded
// once by notesSeed); this view lists and opens them.
//
// Offline reading (lib/offline): each PDF can also be saved onto the
// device (IndexedDB, ~26 MB for the whole set) — per PDF or all at
// once. A saved PDF opens from its device copy (an object URL over
// the stored Blob), so it reads with no connection at all; the
// catalogue itself is cached by App, so the list still renders
// offline. Removing a copy deletes only the device copy.

import { useEffect, useMemo, useRef, useState } from "react";
import { PdfViewer } from "./PdfViewer";
import { SUBJ_COLORS, SUBJ_LIST } from "../lib/deck";
import type { ClassicSchemePref, DesignPref } from "../lib/progress";
import type { ProgressApi } from "../lib/progress";
import {
  idbDeletePdf,
  idbGetPdfBlob,
  idbListPdfs,
  idbPutPdf,
  type StoredPdfMeta,
} from "../lib/offline";
import { FluidColorToggle } from "./FluidColorToggle";
import { ClassicSchemeToggle } from "./ClassicSchemeToggle";
import { DashboardNav } from "./DashboardBar";

export interface NoteRow {
  id: number;
  subj: string;
  title: string;
  filename: string;
  pages: number;
  sizeBytes: number;
  url: string;
}

interface NotesViewProps {
  api: ProgressApi;
  designPref: DesignPref;
  cschemePref: ClassicSchemePref;
  fluidAccent: string;
  fluidAccent2: string;
  fluidRecents: string[];
  /** The notes catalogue from the notesHome query (undefined while
   *  it loads). */
  notes: NoteRow[] | undefined;
  notesLoading: boolean;
  /** True while the one-time notesSeed import is running. */
  seeding: boolean;
  /** Set when the seed reported files it could not import. */
  seedMissing: string[];
  onRetrySeed: () => void;
  onCover: () => void;
}

function fmtSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function NotesView(props: NotesViewProps) {
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);

  // ---- offline copies: which PDFs are stored on this device, which
  // saves are in flight, and the save-all run's progress.
  const [stored, setStored] = useState<Map<number, StoredPdfMeta>>(new Map());
  const [savingIds, setSavingIds] = useState<ReadonlySet<number>>(new Set());
  const [saveAll, setSaveAll] = useState<{ done: number; total: number } | null>(null);
  const [offlineMsg, setOfflineMsg] = useState("");
  const cancelSaveAllRef = useRef(false);
  // The reader's source for the open PDF: an object URL over the
  // device copy when one is saved, otherwise the server blob URL.
  const [openSrc, setOpenSrc] = useState("");
  const objUrlRef = useRef("");
  const openTokenRef = useRef(0);

  useEffect(() => {
    let live = true;
    void idbListPdfs()
      .then((rows) => {
        if (live) setStored(new Map(rows.map((r) => [r.id, r])));
      })
      .catch(() => {
        /* IndexedDB unavailable — offline copies simply don't show */
      });
    return () => {
      live = false;
    };
  }, []);

  const notes = props.notes ?? [];
  const totalPages = notes.reduce((s, n) => s + n.pages, 0);
  const totalBytes = notes.reduce((s, n) => s + n.sizeBytes, 0);
  const storedCount = notes.filter((n) => stored.has(n.id)).length;
  const storedBytes = notes.reduce((s, n) => s + (stored.get(n.id)?.sizeBytes ?? 0), 0);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        n.subj.toLowerCase().includes(q) ||
        n.filename.toLowerCase().includes(q),
    );
  }, [notes, query]);
  const open = notes.find((n) => n.id === openId) ?? null;
  const openStored = open ? stored.has(open.id) : false;

  const saveOne = async (n: NoteRow): Promise<boolean> => {
    if (!n.url) {
      setOfflineMsg(
        `Couldn't save ${n.title} — no download link came back from the server. Try again when you're online.`,
      );
      return false;
    }
    setSavingIds((s) => new Set(s).add(n.id));
    try {
      const res = await fetch(n.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      if (blob.size === 0) throw new Error("empty download");
      await idbPutPdf(n.id, blob);
      setStored((m) => new Map(m).set(n.id, { id: n.id, sizeBytes: blob.size, savedAt: Date.now() }));
      return true;
    } catch {
      setOfflineMsg(
        `Couldn't save ${n.title} for offline reading — check your connection and try again.`,
      );
      return false;
    } finally {
      setSavingIds((s) => {
        const next = new Set(s);
        next.delete(n.id);
        return next;
      });
    }
  };

  const removeOne = async (n: NoteRow) => {
    try {
      await idbDeletePdf(n.id);
    } catch {
      /* the copy is dropped from the list either way */
    }
    setStored((m) => {
      const next = new Map(m);
      next.delete(n.id);
      return next;
    });
  };

  const saveAllNotes = async () => {
    const missing = notes.filter((n) => !stored.has(n.id));
    if (missing.length === 0) return;
    cancelSaveAllRef.current = false;
    setOfflineMsg("");
    setSaveAll({ done: 0, total: missing.length });
    let done = 0;
    for (const n of missing) {
      if (cancelSaveAllRef.current) break;
      const ok = await saveOne(n);
      done += 1;
      setSaveAll({ done, total: missing.length });
      if (!ok) break;
    }
    setSaveAll(null);
  };

  const openNote = async (n: NoteRow) => {
    const token = (openTokenRef.current += 1);
    if (objUrlRef.current) {
      URL.revokeObjectURL(objUrlRef.current);
      objUrlRef.current = "";
    }
    setOpenSrc(n.url);
    setOpenId(n.id);
    if (!stored.has(n.id)) return;
    const blob = await idbGetPdfBlob(n.id).catch(() => null);
    // A slow device read must not override a newer open/close.
    if (!blob || token !== openTokenRef.current) return;
    const url = URL.createObjectURL(blob);
    objUrlRef.current = url;
    setOpenSrc(url);
  };

  const closeNote = () => {
    openTokenRef.current += 1;
    setOpenId(null);
    setOpenSrc("");
    if (objUrlRef.current) {
      URL.revokeObjectURL(objUrlRef.current);
      objUrlRef.current = "";
    }
  };

  return (
    <main>
      {props.designPref === "dashboard" && (
        <DashboardNav
          top
          label="Dashboard sections"
          items={[
            { key: "cover", label: "Overview", onClick: props.onCover },
            { key: "notes", label: "Notes", active: true },
          ]}
        />
      )}
      <section className="stage notes-stage" aria-label="Notes — full subject PDFs">
        <div className="stagetop">
          <span className="sl">Notes · your full subject PDFs</span>
          <span className="stagecounter">
            {notes.length ? `${notes.length} PDFs · ${totalPages} pages` : "–"}
          </span>
        </div>

        <div className="notes-tools">
          <button className="navbtn" type="button" onClick={props.onCover}>
            ← Cover
          </button>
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
          <label className="notes-search">
            <span className="ask-sr">Search the notes by subject</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search subjects…"
              aria-label="Search the notes by subject"
            />
          </label>
        </div>

        {open ? (
          <div className="notes-reader">
            <div className="notes-reader-head">
              <button
                className="navbtn"
                type="button"
                onClick={closeNote}
                aria-label="Back to the notes list"
              >
                ← All notes
              </button>
              <div className="notes-reader-title">
                <h2>{open.title}</h2>
                <p>
                  {open.pages} pages · {fmtSize(open.sizeBytes)} · {open.filename}
                  {openStored ? " · Saved on this device — opens offline" : ""}
                </p>
              </div>
              {(openSrc || open.url) && (
                <a
                  className="notes-dl"
                  href={openSrc || open.url}
                  download={open.filename}
                >
                  Download PDF
                </a>
              )}
            </div>
            {openSrc || open.url ? (
              <PdfViewer
                key={open.id}
                src={openSrc || open.url}
                ariaLabel={`${open.title} — notes PDF`}
                className="notes-pdf"
                labels={{
                  loadError:
                    "Couldn't load this PDF. If you're offline, go back to the list and save it for offline reading first, then open it again.",
                }}
              />
            ) : (
              <div className="empty">
                <b>This PDF isn't available right now.</b>
                <br />
                Its stored copy didn't resolve — go back and try again in a moment.
              </div>
            )}
          </div>
        ) : props.notesLoading || props.seeding ? (
          <div className="empty" style={{ marginTop: "8vh" }}>
            <b>{props.seeding ? "Bringing your notes in…" : "Loading your notes…"}</b>
            <br />
            {props.seeding
              ? "Copying all 16 subject PDFs into the deck's own storage — this happens once, then the tab opens straight away."
              : "Fetching the notes catalogue from the server."}
          </div>
        ) : notes.length === 0 ? (
          <div className="empty" style={{ marginTop: "8vh" }}>
            <b>No notes PDFs are stored yet.</b>
            <br />
            {props.seedMissing.length > 0
              ? `These files could not be read: ${props.seedMissing.join(", ")}.`
              : "The one-time import didn't bring any files in."}
            <div style={{ marginTop: 14 }}>
              <button className="btn primary" type="button" onClick={props.onRetrySeed}>
                Try the import again
              </button>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty" style={{ marginTop: "6vh" }}>
            <b>No subject matches “{query.trim()}”.</b>
            <br />
            Clear the search to see all {notes.length} notes PDFs.
          </div>
        ) : (
          <>
            <p className="notes-intro">
              Your complete handwritten-notes set — the same 16 PDFs the deck's theory cards,
              formulas and figures were built from. Tap a subject to read its PDF here, page by
              page.
            </p>
            <div className="notes-offline">
              <div className="notes-offline-main">
                <b>Offline reading</b>
                <p>
                  {storedCount === 0
                    ? `Nothing saved on this device yet. Save the set (${fmtSize(totalBytes)}) and every PDF opens with no connection.`
                    : storedCount === notes.length
                      ? `All ${notes.length} PDFs are saved on this device (${fmtSize(storedBytes)}) — they open with no connection.`
                      : `${storedCount} of ${notes.length} PDFs saved on this device (${fmtSize(storedBytes)}) — the saved ones open with no connection.`}
                </p>
                {offlineMsg && (
                  <p className="notes-offline-err" role="alert">
                    {offlineMsg}
                  </p>
                )}
              </div>
              {saveAll ? (
                <span className="notes-offline-actions">
                  <span className="notes-offline-prog" role="status">
                    Saving {saveAll.done} of {saveAll.total}…
                  </span>
                  <button
                    className="notes-savebtn"
                    type="button"
                    onClick={() => {
                      cancelSaveAllRef.current = true;
                    }}
                  >
                    Stop
                  </button>
                </span>
              ) : storedCount < notes.length ? (
                <button
                  className="notes-savebtn primary"
                  type="button"
                  onClick={() => void saveAllNotes()}
                >
                  Save all for offline
                </button>
              ) : (
                <span className="notes-offline-done">All saved ✓</span>
              )}
            </div>
            <ul className="notes-list">
              {filtered.map((n) => {
                const idx = SUBJ_LIST.indexOf(n.subj);
                const col = SUBJ_COLORS[(idx >= 0 ? idx : 0) % SUBJ_COLORS.length] ?? "#8a7d5a";
                const isStored = stored.has(n.id);
                return (
                  <li key={n.id} className="notes-item">
                    <button
                      type="button"
                      className="notes-row"
                      onClick={() => void openNote(n)}
                      aria-label={`Open ${n.title} notes PDF — ${n.pages} pages${isStored ? " (saved on this device)" : ""}`}
                    >
                      <span
                        className="notes-dot"
                        style={{ background: col }}
                        aria-hidden="true"
                      />
                      <span className="notes-row-main">
                        <span className="notes-row-title">{n.title}</span>
                        <span className="notes-row-sub">{n.filename}</span>
                      </span>
                      <span className="notes-row-meta">
                        {n.pages} pages · {fmtSize(n.sizeBytes)}
                      </span>
                      <span className="notes-row-go" aria-hidden="true">
                        Read →
                      </span>
                    </button>
                    {isStored ? (
                      <span className="notes-saved">
                        <span className="notes-saved-tag">Saved offline</span>
                        <button
                          type="button"
                          className="notes-remove"
                          onClick={() => void removeOne(n)}
                          aria-label={`Remove the offline copy of ${n.title} from this device`}
                        >
                          Remove
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="notes-savebtn"
                        disabled={savingIds.has(n.id) || saveAll != null}
                        onClick={() => void saveOne(n)}
                        aria-label={`Save ${n.title} on this device for offline reading`}
                      >
                        {savingIds.has(n.id) ? "Saving…" : "Save offline"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>
    </main>
  );
}
