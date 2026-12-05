import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Vercel client build (replaces the Hatch SDK's `buildClient()`).
// Entry: client/index.html. Output: client/dist/ — index.html plus
// hashed JS/CSS under assets/, the same shape as the source deck's
// client/dist. The PDF.js worker ships from public/assets/pdfjs/
// (copied verbatim into dist/assets/pdfjs/).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
