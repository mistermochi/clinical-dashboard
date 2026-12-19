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

// PWA: cache the app shell + hashed assets in production only.
// In dev, Vite serves unhashed module URLs that must never be cached by a SW.
if ("serviceWorker" in navigator) {
  if (import.meta.env.PROD && location.protocol === "https:") {
    window.addEventListener("load", () => {
      void navigator.serviceWorker.register("/sw.js").catch(() => {
        /* installability is a nicety, never a blocker */
      });
    });
  } else {
    void navigator.serviceWorker.getRegistrations().then((regs) => {
      for (const reg of regs) void reg.unregister();
    });
    if ("caches" in window) {
      void caches.keys().then((keys) => {
        for (const key of keys) {
          if (key.startsWith("clinical-notes-")) void caches.delete(key);
        }
      });
    }
  }
}
