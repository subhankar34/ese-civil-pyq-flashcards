// Upload panel: pick a file, send it to the server for parsing, preview
// exactly what was found (count, first cards, skipped rows, source file),
// then Confirm to add the cards to the server-side "Uploaded" section or
// Cancel to discard the preview. Nothing is stored before Confirm.

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "../api";
import { bytesToBase64, fileToBase64 } from "../lib/base64";

type ParseResult = ApiResponse<typeof api, "parseUpload">;
type ParsedCard = NonNullable<ParseResult["cards"]>[number];

const MAX_MB = 10;
/** Raw bytes per staged slice for .apkg/.pdf uploads (~683 KB encoded):
 *  small enough that no single call carries a whole large file. */
const CHUNK_BYTES = 512 * 1024;

function newStageId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return "upl-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
  }
}

interface UploadPanelProps {
  open: boolean;
  files: { name: string; count: number }[];
  onClose: () => void;
  onAdded: () => void;
}

type Phase =
  | { kind: "idle" }
  | { kind: "parsing"; name: string; detail?: string }
  | { kind: "error"; message: string }
  | { kind: "preview"; name: string; result: ParseResult }
  | { kind: "adding" }
  | { kind: "done"; name: string; added: number };

export function UploadPanel(props: UploadPanelProps) {
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const fileRef = useRef<HTMLInputElement | null>(null);

  if (!props.open) return null;

  async function pick(file: File) {
    if (file.size > MAX_MB * 1024 * 1024) {
      setPhase({
        kind: "error",
        message: `“${file.name}” is ${(file.size / 1048576).toFixed(1)} MB — over the ${MAX_MB} MB limit. Split the file or export a smaller deck and try again.`,
      });
      return;
    }
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".apkg") || lower.endsWith(".pdf")) {
      await stagedPick(file);
      return;
    }
    setPhase({ kind: "parsing", name: file.name });
    try {
      const { dataBase64 } = await fileToBase64(file);
      const result = await api.parseUpload({ filename: file.name, dataBase64 });
      if (!result.ok) {
        setPhase({ kind: "error", message: result.error ?? "That file could not be parsed." });
      } else {
        setPhase({ kind: "preview", name: file.name, result });
      }
    } catch {
      setPhase({ kind: "error", message: "The upload failed — check your connection and try again." });
    }
  }

  /** Binary files (.apkg/.pdf) are sent in slices and assembled on the
   *  server: a deck package with pictures runs to several megabytes,
   *  and one giant call proved unreliable. Each slice is a small,
   *  ordinary action call. */
  async function stagedPick(file: File) {
    const stageId = newStageId();
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const parts = Math.max(1, Math.ceil(buf.length / CHUNK_BYTES));
      for (let i = 0; i < parts; i++) {
        setPhase({
          kind: "parsing",
          name: file.name,
          detail: parts > 1 ? `Sending part ${i + 1} of ${parts}…` : "Sending the file…",
        });
        const slice = buf.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES);
        const res = await api.stageUploadChunk({
          stageId,
          index: i,
          dataBase64: bytesToBase64(slice),
        });
        if (!res.ok) {
          setPhase({ kind: "error", message: res.error ?? "That part of the file could not be sent." });
          void api.discardStagedUpload({ stageId }).catch(() => undefined);
          return;
        }
      }
      setPhase({ kind: "parsing", name: file.name, detail: "Reading the file on the server…" });
      const result = await api.parseStagedUpload({ stageId, filename: file.name, parts });
      if (!result.ok) {
        setPhase({ kind: "error", message: result.error ?? "That file could not be parsed." });
        void api.discardStagedUpload({ stageId }).catch(() => undefined);
      } else {
        setPhase({ kind: "preview", name: file.name, result });
      }
    } catch {
      setPhase({ kind: "error", message: "The upload failed — check your connection and try again." });
      void api.discardStagedUpload({ stageId }).catch(() => undefined);
    }
  }

  async function confirm() {
    if (phase.kind !== "preview") return;
    const { name, result } = phase;
    setPhase({ kind: "adding" });
    try {
      const res = await api.addUploadedCards({
        filename: name,
        cards: result.cards ?? [],
        notes: result.notes ?? [],
        stageId: result.stageId,
      });
      await queryClient.invalidateQueries({ queryKey: ["uploaded"] });
      setPhase({ kind: "done", name, added: res.added });
      props.onAdded();
    } catch {
      setPhase({ kind: "preview", name, result });
    }
  }

  function cancelPreview() {
    if (phase.kind === "preview" && phase.result.stageId) {
      void api.discardStagedUpload({ stageId: phase.result.stageId }).catch(() => undefined);
    }
    setPhase({ kind: "idle" });
  }

  async function removeFile(name: string) {
    try {
      await api.deleteUploadedFile({ filename: name });
      await queryClient.invalidateQueries({ queryKey: ["uploaded"] });
    } catch {
      /* list refreshes on next open; a failed delete changes nothing */
    }
  }

  const previewCards: ParsedCard[] = phase.kind === "preview" ? (phase.result.cards ?? []) : [];
  const previewPics = previewCards.reduce(
    (a, c) => a + (c.frontImgs?.length ?? 0) + (c.backImgs?.length ?? 0),
    0,
  );

  return (
    <div className="ask-panel" role="dialog" aria-modal="true" aria-label="Upload cards from a file">
      <div className="ask-back" onClick={props.onClose} />
      <div className="ask-sheet upl-sheet">
        <div className="ask-head">
          <div>
            <div className="ask-kicker">Your files</div>
            <div className="ask-title">Upload cards</div>
            <div className="ask-sub">
              Add your own cards to a separate Uploaded section. They are stored on the server with your
              progress, and the core deck counts (88 theory · 1,500 PYQ) never change.
            </div>
          </div>
          <div className="ask-headbtns">
            <button type="button" aria-label="Close upload" onClick={props.onClose}>✕</button>
          </div>
        </div>

        <div className="ask-msgs upl-body">
          {phase.kind === "idle" || phase.kind === "error" || phase.kind === "done" ? (
            <>
              <div className="upl-formats">
                <p><b>Accepted files (max {MAX_MB} MB):</b></p>
                <ul>
                  <li><b>.csv / .tsv</b> — one card per row: first column is the front, second column the back. A header row or an extra column can carry the subject/tags. Anki's text export works as-is.</li>
                  <li><b>.apkg</b> — an Anki deck package, including current Anki and AnkiDroid exports: its notes become cards (first text field is the front, the rest the back; cloze notes become a fill-in-the-blank front with the completed sentence as the back; tags that name one of the 16 subjects file the card under that subject, otherwise under the deck's name). Pictures inside notes are extracted from the package and shown on the cards themselves — a note whose answer is a picture imports as a card with that picture as its answer.</li>
                  <li><b>.pdf</b> — the text is extracted and split by headings into one theory card per section; the full text also becomes searchable by the AI assistant.</li>
                  <li><b>.txt / .md</b> — split by headings into theory cards, or by blank lines into front/back cards.</li>
                </ul>
                <p className="upl-note">
                  Cards use exactly the text in your file — nothing is rewritten or added. If an .apkg ever
                  fails to read, export the same deck from Anki via File → Export → “Notes in Plain Text”
                  and upload that file instead; it imports the same notes.
                </p>
              </div>

              {phase.kind === "error" && (
                <div className="upl-error" role="alert">{phase.message}</div>
              )}
              {phase.kind === "done" && (
                <div className="upl-done">
                  ✓ Added {phase.added} card{phase.added === 1 ? "" : "s"} from “{phase.name}” to your
                  Uploaded section. Find them under Browse → Uploaded, or the Uploaded card on the cover.
                </div>
              )}

              <input
                ref={fileRef}
                type="file"
                accept=".apkg,.csv,.tsv,.pdf,.txt,.md"
                aria-label="Choose a file to upload"
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void pick(f);
                }}
              />
              <button
                className="btn primary upl-pick"
                type="button"
                onClick={() => fileRef.current?.click()}
              >
                Choose a file to upload
              </button>

              {props.files.length > 0 && (
                <div className="upl-files">
                  <h4>Already uploaded</h4>
                  {props.files.map((f) => (
                    <div className="upl-filerow" key={f.name}>
                      <span className="fn">{f.name}</span>
                      <span className="fc">{f.count} card{f.count === 1 ? "" : "s"}</span>
                      <button type="button" onClick={() => void removeFile(f.name)}>
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}

          {phase.kind === "parsing" && (
            <div className="upl-status">{phase.detail ?? `Reading “${phase.name}” on the server…`}</div>
          )}
          {phase.kind === "adding" && <div className="upl-status">Adding the cards…</div>}

          {phase.kind === "preview" && (
            <div className="upl-preview">
              <div className="upl-phead">
                <b>{previewCards.length} card{previewCards.length === 1 ? "" : "s"} found</b> in “
                {phase.name}”
                {phase.result.format ? ` · ${phase.result.format}` : ""}
                {phase.result.note ? <div className="upl-pnote">{phase.result.note}</div> : null}
                {phase.result.total != null && (
                  <div className="upl-pnote">
                    Read {phase.result.total} note{phase.result.total === 1 ? "" : "s"} from the deck —{" "}
                    {previewCards.length} became card{previewCards.length === 1 ? "" : "s"},{" "}
                    {phase.result.skipped ?? 0} skipped (no usable front and back).
                  </div>
                )}
                {phase.result.total == null && (phase.result.skipped ?? 0) > 0 && (
                  <div className="upl-pnote">
                    {phase.result.skipped} row{phase.result.skipped === 1 ? "" : "s"} skipped — empty, or
                    missing a front or a back.
                  </div>
                )}
                {previewPics > 0 && (
                  <div className="upl-pnote">
                    {previewPics} picture{previewPics === 1 ? "" : "s"} from this file will be stored with
                    the cards and shown on them.
                  </div>
                )}
              </div>
              <div className="upl-plist">
                {previewCards.slice(0, 5).map((c, i) => {
                  const frontPics = c.frontImgs?.length ?? 0;
                  const backPics = c.backImgs?.length ?? 0;
                  return (
                    <div className="upl-pcard" key={i}>
                      <div className="upl-pmeta">
                        {c.kind === "theory" ? "Theory card" : "Flashcard"} · {c.subjName}
                      </div>
                      <div className="upl-pfront">{c.front}</div>
                      <div className="upl-pback">
                        {(c.kind === "theory" ? c.theory : c.back).slice(0, 220)}
                        {(c.kind === "theory" ? c.theory : c.back).length > 220 ? "…" : ""}
                      </div>
                      {frontPics + backPics > 0 && (
                        <div className="upl-pics">
                          {frontPics > 0 &&
                            `Question includes ${frontPics} picture${frontPics === 1 ? "" : "s"}. `}
                          {backPics > 0 &&
                            (c.back
                              ? `Answer includes ${backPics} picture${backPics === 1 ? "" : "s"}.`
                              : `The answer is ${backPics === 1 ? "a picture" : `${backPics} pictures`} — it will show on the card.`)}
                        </div>
                      )}
                    </div>
                  );
                })}
                {previewCards.length > 5 && (
                  <div className="upl-pmore">…and {previewCards.length - 5} more</div>
                )}
              </div>
              <div className="upl-pactions">
                <button className="btn shaky" type="button" onClick={cancelPreview}>
                  Cancel
                </button>
                <button className="btn primary" type="button" onClick={() => void confirm()}>
                  Confirm — add {previewCards.length} card{previewCards.length === 1 ? "" : "s"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
