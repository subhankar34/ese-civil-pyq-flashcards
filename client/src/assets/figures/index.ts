// Figure delivery: every notes / question figure ships INSIDE the JS
// bundle as a WebP data URI (the inline-*.ts chunks below), keyed by the
// figure's original PNG filename — the same keys figures.json and the
// cards' qfig fields use.
//
// Why not the PNG files themselves? As separate bundle assets they are
// fetched by relative URL ("./assets/<file>.png"), and in the shell's
// private rendering that fetch never completes: the <img> sits forever
// on the 1x1 placeholder the renderer swaps in while it resolves the
// file, so every figure showed as a blank white circle with only its
// caption (user report, 2026-11-30 — the Steel "Connections" theory
// card). A data URI needs no fetch at all, in any rendering mode. The
// WebP recompression (quality 82) keeps the whole set at ~4.3 MB
// against 22 MB of PNGs, with the diagrams' labels still sharp.
//
// The PNG masters stay in this folder as the source of the data URIs;
// when one changes, regenerate the inline chunks from it.

import { FIG_CHUNK_0 } from "./inline-0";
import { FIG_CHUNK_1 } from "./inline-1";
import { FIG_CHUNK_2 } from "./inline-2";
import { FIG_CHUNK_3 } from "./inline-3";
import { FIG_CHUNK_4 } from "./inline-4";
import { FIG_CHUNK_5 } from "./inline-5";

export const FIGURE_URLS: Record<string, string> = {
  ...FIG_CHUNK_0,
  ...FIG_CHUNK_1,
  ...FIG_CHUNK_2,
  ...FIG_CHUNK_3,
  ...FIG_CHUNK_4,
  ...FIG_CHUNK_5,
};
