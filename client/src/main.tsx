import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme.css";

const rootEl = document.querySelector<HTMLElement>("[data-generated-space-root]");
if (!rootEl) {
  throw new Error("missing generated space root element");
}

// Plain React Query client (the source deck used the Hatch SDK's
// shared spaceQueryClient; there is no SDK on Vercel). The
// `hatch-space-root` class + `data-hatch-space-root` attribute on the
// outer div are kept — they are harmless here and the styles key
// safe-area / viewport sizing off them.
const queryClient = new QueryClient();

createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <div className="hatch-space-root" data-hatch-space-root>
        <App />
      </div>
    </QueryClientProvider>
  </StrictMode>,
);
