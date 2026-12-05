// In-app PDF reader, replacing the Hatch SDK's `PdfViewer`.
//
// Renders one page at a time onto a canvas with previous/next
// navigation, backed by `pdfjs-dist` directly (the source deck
// bundled PDF.js 5.4.624 the same way). The source is fetched as
// bytes and handed to PDF.js — the raw URL is never navigated to —
// and PDF evaluation is disabled (`isEvalSupported: false`), as the
// SDK's viewer did.
//
// Notes: standard-font data / cmap files are not bundled, so a PDF
// that relies on non-embedded standard-14 fonts renders those glyphs
// with PDF.js's fallback. The 16 notes PDFs embed their fonts, so
// this does not affect them; a user-uploaded PDF that doesn't may
// look slightly different from the SDK's rendering.

import { useEffect, useRef, useState, type CSSProperties } from "react";
import * as pdfjsLib from "pdfjs-dist";

// The worker is copied into the built output at assets/pdfjs/ (see
// public/assets/pdfjs/) so the built dist keeps the source deck's
// shape: index.html + hashed JS/CSS + assets/pdfjs/.
pdfjsLib.GlobalWorkerOptions.workerSrc = `${import.meta.env.BASE_URL}assets/pdfjs/pdf.worker.min.mjs`;

export interface PdfViewerLabels {
  /** Status shown while the PDF bytes and document are loading. */
  loading?: string;
  /** Error shown when the PDF cannot be fetched or opened. */
  loadError?: string;
  /** Error shown when the current page cannot be rendered. */
  pageError?: string;
  /** Label for the previous-page button. */
  previousPage?: string;
  /** Label for the next-page button. */
  nextPage?: string;
  /** Visible page-count text. */
  pageIndicator?: (pageNumber: number, totalPages: number) => string;
  /** Complete accessible name for the page-navigation controls. */
  navigationAriaLabel?: string;
  /** Complete accessible name for the rendered page. */
  pageAriaLabel?: (pageNumber: number, totalPages: number) => string;
}

export interface PdfViewerProps {
  /** A fetchable PDF URL (a blob URL for a device-saved copy, or the
   *  server-issued download URL for a stored PDF). */
  src: string;
  /** Accessible name used for the viewer and English default page labels. */
  ariaLabel?: string;
  /** User-visible and accessible labels. Omitted fields use English defaults. */
  labels?: PdfViewerLabels;
  /** Page shown after loading. Values outside the document are clamped. */
  initialPage?: number;
  className?: string;
  style?: CSSProperties;
}

export function PdfViewer({
  src,
  ariaLabel,
  labels,
  initialPage,
  className,
  style,
}: PdfViewerProps) {
  const label = ariaLabel ?? "PDF document";
  const [doc, setDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pageFailed, setPageFailed] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [page, setPage] = useState(initialPage ?? 1);
  const [containerWidth, setContainerWidth] = useState(0);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    setDoc(null);
    setLoadFailed(false);
    setPageFailed(false);
    setPage(initialPage ?? 1);
    let cancelled = false;
    const controller = new AbortController();
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    (async () => {
      try {
        const res = await fetch(src, { signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        loadingTask = pdfjsLib.getDocument({
          data: bytes,
          isEvalSupported: false,
        });
        const loaded = await loadingTask.promise;
        if (cancelled) {
          await loaded.destroy();
          return;
        }
        setDoc(loaded);
      } catch (e) {
        if (cancelled) return;
        if (e instanceof DOMException && e.name === "AbortError") return;
        setLoadFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
      if (loadingTask !== null) void loadingTask.destroy();
    };
  }, [src, initialPage]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setContainerWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!doc || !canvas || containerWidth <= 0) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    setPageFailed(false);
    setRendering(true);
    (async () => {
      try {
        const pdfPage = await doc.getPage(page);
        if (cancelled) return;
        const base = pdfPage.getViewport({ scale: 1 });
        const scale = containerWidth / base.width;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = pdfPage.getViewport({ scale: scale * dpr });
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        canvas.style.width = `${Math.max(1, Math.floor(base.width * scale))}px`;
        canvas.style.height = `${Math.max(1, Math.floor(base.height * scale))}px`;
        renderTask = pdfPage.render({ canvas, viewport });
        await renderTask.promise;
        if (!cancelled) setRendering(false);
      } catch (e) {
        if (cancelled) return;
        if (!(e instanceof Error && e.name === "RenderingCancelledException")) {
          setPageFailed(true);
          setRendering(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [doc, containerWidth, page]);

  const totalPages = doc?.numPages ?? 0;
  const prevPage = () => setPage((p) => Math.max(1, p - 1));
  const nextPage = () => setPage((p) => (doc ? Math.min(doc.numPages, p + 1) : p));

  const status = loadFailed ? (
    <div role="alert" style={statusStyle}>
      {labels?.loadError ?? "This PDF couldn’t be loaded."}
    </div>
  ) : doc === null ? (
    <div role="status" style={statusStyle}>
      {labels?.loading ?? "Loading PDF…"}
    </div>
  ) : pageFailed ? (
    <div role="alert" style={statusStyle}>
      {labels?.pageError ?? "This PDF page couldn’t be rendered."}
    </div>
  ) : null;

  return (
    <section aria-label={label} className={className} style={{ ...viewerStyle, ...style }}>
      {doc !== null && totalPages > 1 ? (
        <nav aria-label={labels?.navigationAriaLabel ?? `${label} pages`} style={navStyle}>
          <button type="button" disabled={page <= 1} onClick={prevPage}>
            {labels?.previousPage ?? "Previous"}
          </button>
          <span>
            {labels?.pageIndicator?.(page, totalPages) ?? `Page ${page} of ${totalPages}`}
          </span>
          <button type="button" disabled={page >= totalPages} onClick={nextPage}>
            {labels?.nextPage ?? "Next"}
          </button>
        </nav>
      ) : null}
      <div ref={wrapRef} style={pageWrapStyle}>
        {status}
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={
            labels?.pageAriaLabel?.(page, totalPages || 1) ?? `${label}, page ${page}`
          }
          aria-busy={rendering}
          hidden={doc === null || loadFailed || pageFailed}
          style={{ display: "block", maxWidth: "100%" }}
        />
      </div>
    </section>
  );
}

const viewerStyle: CSSProperties = { display: "flex", flexDirection: "column", gap: 8 };
const navStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
};
const pageWrapStyle: CSSProperties = { width: "100%", overflow: "hidden" };
const statusStyle: CSSProperties = { padding: "24px 8px", textAlign: "center" };
