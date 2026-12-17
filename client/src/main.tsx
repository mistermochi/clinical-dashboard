import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import "./theme.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
  },
});

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("missing #root element");
}

createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      {/* Class kept from the Muse space: theme.css safe-area rules
          select on it. */}
      <div className="hatch-space-root" data-hatch-space-root>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Navigate to="/review" replace />} />
            <Route path="/*" element={<App />} />
          </Routes>
        </BrowserRouter>
      </div>
    </QueryClientProvider>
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
