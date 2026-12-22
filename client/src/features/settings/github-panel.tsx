/* Moved verbatim from App.tsx (refactor Pass 2): lines 4878-5051. */
import "./settings.css";
import { instantLabel, copyText } from "../../app/helpers";
import { type DiagnosticStep, testConnection, tokenStorageWarning } from "../../github/diagnostics";
import { GH_REPO, type GhStatus, type GithubConnection } from "../../github/base";
import { normalizeToken, tokenFormatProblem } from "../../github/token";

import type { CopilotSettings } from "../../lib/openrouter";
import { storageGet, storageSet } from "../../storage";
import { IconKey, IconSync } from "../../ui/icons";
import { Button, ConfirmButton, SegmentedToggle, TextField } from "../../ui/primitives";
import { CopilotSettingsFields } from "../copilot/copilot-settings";
import { EVIDENCE_EMAIL_KEY } from "../evidence/constants";
import { SettingsFields } from "../../ui/settings-fields";
import { shortcutUrlTemplate } from "../capture/share-params";
import { type FormEvent, useState } from "react";

export type { GhStatus };

export function GithubPanel({
  status,
  connection,
  liveCount,
  indexedCount,
  liveLoadedAt,
  error,
  onConnect,
  onDisconnect,
  onRefresh,
  copilotSettings,
  onCopilotSettingsChange,
}: {
  status: GhStatus;
  connection: GithubConnection | null;
  liveCount: number | null;
  indexedCount: number;
  liveLoadedAt: Date | null;
  error: string | null;
  onConnect: (token: string) => Promise<boolean>;
  onDisconnect: () => void;
  onRefresh: () => void;
  copilotSettings?: CopilotSettings;
  onCopilotSettingsChange?: (next: CopilotSettings) => void;
}) {
  const [tab, setTab] = useState<"github" | "evidence" | "copilot" | "shortcut">("github");
  const [tokenInput, setTokenInput] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<DiagnosticStep[] | null>(null);
  const [testing, setTesting] = useState(false);
  const [copiedTemplate, setCopiedTemplate] = useState(false);
  const [pubmedEmail, setPubmedEmail] = useState(() => storageGet(EVIDENCE_EMAIL_KEY) ?? "");
  // Probed once on mount: if this browser/frame cannot persist the
  // token, say so up front instead of silently forgetting it on reload.
  const [storageWarning] = useState<string | null>(() => tokenStorageWarning());
  const template =
    typeof window !== "undefined"
      ? shortcutUrlTemplate(window.location.href)
      : "";
  const connecting = status === "connecting";

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    const problem = tokenFormatProblem(tokenInput);
    if (problem) {
      setInputError(problem);
      return;
    }
    setInputError(null);
    setDiagnostic(null);
    // Keep the paste in the field until GitHub accepts it, so a network
    // hiccup doesn't mean pasting the whole token again.
    void onConnect(normalizeToken(tokenInput)).then((ok) => {
      if (ok) setTokenInput("");
    });
  };

  const runTest = (token: string) => {
    // No format gate: environment/reachability probes run even with an
    // empty or mangled paste — that is exactly the state being diagnosed.
    setInputError(null);
    setTesting(true);
    setDiagnostic(null);
    void testConnection(token)
      .then((result) => setDiagnostic(result.steps))
      .finally(() => setTesting(false));
  };

  const diagnosticList = diagnostic && (
    <div className="gh-diagnostic" aria-live="polite">
      <p className="gh-diagnostic-title">Connection test</p>
      <ul>
        {diagnostic.map((step) => (
          <li key={step.label} className={step.ok ? "is-ok" : "is-fail"}>
            <span className="mono">{step.label}</span> — {step.detail}
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <section className="sync-panel gh-panel" aria-label="Settings">
      <SegmentedToggle className="settings-tabs" role="group" aria-label="Settings sections">
        <button type="button" aria-pressed={tab === "github"} onClick={() => setTab("github")}>
          GitHub
        </button>
        <button type="button" aria-pressed={tab === "evidence"} onClick={() => setTab("evidence")}>
          Evidence
        </button>
        <button type="button" aria-pressed={tab === "copilot"} onClick={() => setTab("copilot")}>
          Copilot
        </button>
        <button type="button" aria-pressed={tab === "shortcut"} onClick={() => setTab("shortcut")}>
          Share shortcut
        </button>
      </SegmentedToggle>
      {tab === "github" && (
      <>
      {storageWarning && (
        <p className="form-error" role="alert">
          {storageWarning}
        </p>
      )}
      {connection ? (
        <>
          <p className="gh-status">
            <span className="gh-dot is-on" aria-hidden="true" />
            <span className="mono">{connection.repoFullName}</span>
            <span className="mono">{connection.baseBranch}</span>
            {liveCount !== null && <span>{indexedCount}/{liveCount} indexed</span>}
            {liveLoadedAt && <span>Checked {instantLabel(liveLoadedAt.toISOString())}</span>}
          </p>
          {error && <p className="form-error">{error}</p>}
          <div className="sync-actions">
            <Button variant="text" type="button" disabled={connecting} onClick={onRefresh}>
              {IconSync}
              {connecting ? "Reloading…" : "Reload index"}
            </Button>
            <Button variant="text"
              type="button"
             
              disabled={testing}
              onClick={() => runTest(connection.token)}
            >
              {testing ? "Testing…" : "Test connection"}
            </Button>
            <ConfirmButton
              variant="text"
              danger
              type="button"
              confirmLabel="Disconnect? Token must be pasted again — tap again"
              onConfirm={onDisconnect}
            >
              Disconnect
            </ConfirmButton>
          </div>
          {diagnosticList}
        </>
      ) : (
        <>
          <ol className="gh-steps">
            <li>
              On GitHub, open <b>Settings → Developer settings → Fine-grained tokens</b>{" "}
              and choose <b>Generate new token</b>.
            </li>
            <li>
              Repository access: <b>Only select repositories</b> →{" "}
              <span className="mono">{GH_REPO}</span> and nothing else.
            </li>
            <li>
              Permissions, all <b>Read and write</b>: <b>Contents</b>,{" "}
              <b>Pull requests</b>, <b>Issues</b>. Leave everything else as no access.
            </li>
            <li>Set an expiry.</li>
            <li>Paste the token below. Never paste it into chat.</li>
          </ol>
          <form className="gh-form" onSubmit={submit}>
            <label htmlFor="gh-token">Fine-grained personal access token</label>
            <TextField
              id="gh-token"
              type="password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="github_pat_…"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            {inputError && <p className="form-error">{inputError}</p>}
            {error && <p className="form-error">{error}</p>}
            <div className="sync-actions">
              <Button variant="primary" type="submit" disabled={connecting}>
                {IconKey}
                {connecting ? "Connecting…" : "Connect"}
              </Button>
              <Button variant="text"
                type="button"
               
                disabled={testing || connecting}
                onClick={() => runTest(tokenInput)}
              >
                {testing ? "Testing…" : "Test connection"}
              </Button>
            </div>
          </form>
          {diagnosticList}
          <p className="gh-note">
            Token stays in this browser only, sent only to{" "}
            <span className="mono">api.github.com</span>. Each browser needs its own paste.
          </p>
        </>
      )}
      </>
      )}
      {tab === "shortcut" && (
      <section className="shortcut-recipe" aria-label="Capture from share sheet">
        <h2>Capture from share sheet</h2>
        <ol>
          <li>
            iPhone: Shortcuts → new shortcut → <b>Receive</b> URLs and text
            from Share Sheet.
          </li>
          <li>
            Add <b>URL</b> with the template below, replacing [Title],
            [Text] and [URL] with the Shortcut Input variables (URL-encode
            each), then <b>Open URL</b>.
          </li>
          <li>
            Sharing then opens the panel with the source already looked up —
            pick the note and review. The same link shape works from any
            share target that passes title/text/url.
          </li>
        </ol>
        <div className="shortcut-template-row">
          <TextField
            aria-label="Shortcut URL template"
            value={template}
            readOnly
            onFocus={(e) => e.target.select()}
          />
          <Button
            variant="quiet"
            type="button"
            onClick={() =>
              void copyText(template).then((ok) => {
                setCopiedTemplate(ok);
                window.setTimeout(() => setCopiedTemplate(false), 2500);
              })
            }
          >
            {copiedTemplate ? "Copied" : "Copy"}
          </Button>
        </div>
      </section>
      )}
      {tab === "copilot" && (
      <section className="shortcut-recipe" aria-label="Copilot settings">
        <h2>Copilot (OpenRouter)</h2>
        <p className="gh-note">
          Bring your own OpenRouter key to chat about the open note in
          the right sidebar. Note text is sent to openrouter.ai only
          when you send a Copilot message, with the context chips
          showing exactly what goes. Replies never edit a note by
          themselves. No patient data in Copilot, ever.
        </p>
        <CopilotSettingsFields settings={copilotSettings} onChange={onCopilotSettingsChange} />
      </section>
      )}
      {tab === "evidence" && (
      <section className="shortcut-recipe" aria-label="Evidence settings">
        <h2>Evidence search keys</h2>
        <SettingsFields
          order="openalex-first"
          tavilyNote={
            <span>
              Guideline-site search sends search terms to Tavily
              (api.tavily.com), restricted to guideline domains. No key is
              needed; a free key only lifts the keyless rate limit.
            </span>
          }
        />
        <label className="ui-field-label">
          Email for PubMed (optional)
          <TextField
            type="email"
            value={pubmedEmail}
            autoComplete="email"
            placeholder="you@example.com"
            onChange={(e) => {
              setPubmedEmail(e.target.value);
              try {
                storageSet(EVIDENCE_EMAIL_KEY, e.target.value);
              } catch {
                // Device storage unavailable; email stays for this session.
              }
            }}
          />
          <span>
            Sent only to NCBI PubMed/Europe PMC requests as recommended contact metadata.
          </span>
        </label>
      </section>
      )}
    </section>
  );
}

/* ---------- app ---------- */
