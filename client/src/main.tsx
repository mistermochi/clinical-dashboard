import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./ui/error-boundary";
import "./theme.css";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("missing #root element");
}

createRoot(rootEl).render(
  <StrictMode>
    {/* Class kept from the Muse space: theme.css safe-area rules
        select on it. */}
    <div className="hatch-space-root" data-hatch-space-root>
      {/* Shell boundary: a render crash anywhere shows Reload /
          Go to Notes, never an empty root. */}
      <ErrorBoundary variant="shell">
        <App />
      </ErrorBoundary>
    </div>
  </StrictMode>,
);

// PWA: cache the app shell + hashed assets; /api always hits network.
if ("serviceWorker" in navigator && location.protocol === "https:") {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => {
      /* installability is a nicety, never a blocker */
    });
  });
}
