import { type FormEvent, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  KeyRound,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { copyText, instantLabel } from "../../app/helpers";
import { ShadcnButton } from "../../components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../components/ui/collapsible";
import { Input } from "../../components/ui/input";
import { Separator } from "../../components/ui/separator";
import { Tabs, TabsList, TabsTrigger } from "../../components/ui/tabs";
import { GH_REPO, type GhStatus, type GithubConnection } from "../../github/base";
import {
  testConnection,
  tokenStorageWarning,
  type DiagnosticStep,
} from "../../github/diagnostics";
import { normalizeToken, tokenFormatProblem } from "../../github/token";
import type { CopilotSettings } from "../../lib/openrouter";
import { cn } from "../../lib/utils";
import { storageGet, storageSet } from "../../storage";
import { ConfirmButton } from "../../ui/primitives";
import { SecretKeyField } from "../../ui/secret-key-field";
import { SettingsFields } from "../../ui/settings-fields";
import { shortcutUrlTemplate } from "../capture/share-params";
import { CopilotSettingsFields } from "../copilot/copilot-settings";
import { EVIDENCE_EMAIL_KEY } from "../evidence/constants";
import { buildSettingsSections, type SettingsSection } from "./settings-nav";

export type { GhStatus, SettingsSection };

const SECTION_HEADINGS: Record<SettingsSection, { title: string; subtitle: string }> = {
  github: {
    title: "GitHub",
    subtitle: "Connect your vault repository to sync notes, edits, and inbox gaps.",
  },
  evidence: {
    title: "Evidence",
    subtitle: "Optional search keys to lift keyless rate limits. Everything works without them.",
  },
  copilot: {
    title: "Copilot",
    subtitle: "Bring your own OpenRouter key to chat about the open note. No patient data, ever.",
  },
  shortcut: {
    title: "Share shortcut",
    subtitle: "Send URLs or snippets straight from the mobile share sheet into capture.",
  },
};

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
  section,
  onSectionChange,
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
  section?: SettingsSection;
  onSectionChange?: (next: SettingsSection) => void;
}) {
  const [localTab, setLocalTab] = useState<SettingsSection>("github");
  const tab = section ?? localTab;
  const setTab = (next: SettingsSection) => {
    setLocalTab(next);
    onSectionChange?.(next);
  };

  const [tokenInput, setTokenInput] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<DiagnosticStep[] | null>(null);
  const [testing, setTesting] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [copiedTemplate, setCopiedTemplate] = useState(false);
  const [pubmedEmail, setPubmedEmail] = useState(
    () => storageGet(EVIDENCE_EMAIL_KEY) ?? "",
  );
  const [storageWarning] = useState<string | null>(() => tokenStorageWarning());

  const template =
    typeof window !== "undefined"
      ? shortcutUrlTemplate(window.location.href)
      : "";
  const connecting = status === "connecting";
  const meta = SECTION_HEADINGS[tab];
  const sections = buildSettingsSections({
    connected: Boolean(connection),
    copilotConfigured: Boolean(copilotSettings?.apiKey?.trim()),
  });

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    const problem = tokenFormatProblem(tokenInput);
    if (problem) {
      setInputError(problem);
      return;
    }
    setInputError(null);
    setDiagnostic(null);
    void onConnect(normalizeToken(tokenInput)).then((ok) => {
      if (ok) setTokenInput("");
    });
  };

  const runTest = (token: string) => {
    setInputError(null);
    setTesting(true);
    setDiagnostic(null);
    void testConnection(token)
      .then((result) => setDiagnostic(result.steps))
      .finally(() => setTesting(false));
  };

  const diagnosticList = diagnostic && (
    <div
      className="rounded-lg border border-border bg-card p-4"
      aria-live="polite"
    >
      <p className="mb-2.5 text-sm font-semibold text-foreground">
        Connection test
      </p>
      <ul className="flex flex-col divide-y divide-border">
        {diagnostic.map((step) => (
          <li
            key={step.label}
            className="flex items-start gap-2.5 py-2 text-xs first:pt-0 last:pb-0"
          >
            {step.ok ? (
              <CheckCircle2
                className="mt-0.5 size-4 shrink-0 text-[var(--done)]"
                aria-hidden="true"
              />
            ) : (
              <XCircle
                className="mt-0.5 size-4 shrink-0 text-destructive"
                aria-hidden="true"
              />
            )}
            <span className="min-w-0 leading-relaxed">
              <span className="font-mono font-medium text-foreground">
                {step.label}
              </span>
              <span className="text-muted-foreground"> — {step.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <section
      className="mx-auto flex w-full max-w-[72ch] flex-col gap-5 px-4 py-4 pb-14 sm:px-6"
      aria-label="Settings"
    >
      {/* Mobile & tablet switcher — on desktop (>=1024px) navigation sits in the left sidebar. */}
      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as SettingsSection)}
        className="lg:hidden"
      >
        <TabsList aria-label="Settings sections">
          {sections.map((item) => (
            <TabsTrigger key={item.id} value={item.id}>
              {item.shortLabel}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
          {meta.title}
        </h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {meta.subtitle}
        </p>
      </header>

      {tab === "github" && (
        <div className="flex flex-col gap-4">
          {storageWarning && (
            <p
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs font-medium text-destructive"
              role="alert"
            >
              {storageWarning}
            </p>
          )}

          {connection ? (
            <div className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
              <div className="flex flex-col gap-1">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <CheckCircle2
                    className="size-4 shrink-0 text-[var(--done)]"
                    aria-hidden="true"
                  />
                  Connected
                </span>
                <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                  <span className="font-mono text-foreground">
                    {connection.repoFullName}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{connection.baseBranch}</span>
                  {liveCount !== null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{`${indexedCount}/${liveCount} indexed`}</span>
                    </>
                  )}
                  {liveLoadedAt && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{`Checked ${instantLabel(liveLoadedAt.toISOString())}`}</span>
                    </>
                  )}
                </p>
              </div>

              {error && (
                <p className="text-xs font-medium text-destructive" role="alert">
                  {error}
                </p>
              )}

              <Separator />

              <div className="flex flex-wrap items-center gap-2">
                <ShadcnButton
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={connecting}
                  onClick={onRefresh}
                >
                  <RefreshCw
                    className={cn("size-3.5", connecting && "animate-spin")}
                    aria-hidden="true"
                  />
                  {connecting ? "Reloading…" : "Reload index"}
                </ShadcnButton>
                <ShadcnButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={testing}
                  onClick={() => runTest(connection.token)}
                >
                  {testing ? "Testing…" : "Test connection"}
                </ShadcnButton>
                <div className="ml-auto">
                  <ConfirmButton
                    variant="text"
                    danger
                    type="button"
                    confirmLabel="Disconnect? Tap again"
                    onConfirm={onDisconnect}
                  >
                    Disconnect
                  </ConfirmButton>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <form
                onSubmit={submit}
                className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
              >
                <SecretKeyField
                  id="gh-token"
                  label="Fine-grained personal access token"
                  value={tokenInput}
                  onChange={(next) => {
                    setTokenInput(next);
                    if (inputError) setInputError(null);
                  }}
                  placeholder="github_pat_…"
                  error={inputError ?? error}
                  description={
                    <>
                      Stored in this browser only and sent only to{" "}
                      <span className="font-mono">api.github.com</span>. Never
                      paste it into chat.
                    </>
                  }
                />
                <div className="flex flex-wrap items-center gap-2">
                  <ShadcnButton
                    type="submit"
                    variant="default"
                    size="sm"
                    disabled={connecting}
                  >
                    <KeyRound className="size-3.5" aria-hidden="true" />
                    {connecting ? "Connecting…" : "Connect"}
                  </ShadcnButton>
                  <ShadcnButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={testing || connecting}
                    onClick={() => runTest(tokenInput)}
                  >
                    {testing ? "Testing…" : "Test connection"}
                  </ShadcnButton>
                </div>
              </form>

              <Collapsible open={guideOpen} onOpenChange={setGuideOpen}>
                <CollapsibleTrigger className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {guideOpen ? (
                    <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                  )}
                  How to create a fine-grained token
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <ol className="mt-2 flex list-decimal flex-col gap-2 rounded-lg border border-border bg-muted/40 py-3.5 pl-8 pr-4 text-xs leading-relaxed text-muted-foreground">
                    <li>
                      On GitHub, open{" "}
                      <strong className="font-medium text-foreground">
                        Settings → Developer settings → Fine-grained tokens
                      </strong>{" "}
                      and choose{" "}
                      <strong className="font-medium text-foreground">
                        Generate new token
                      </strong>
                      .
                    </li>
                    <li>
                      Repository access:{" "}
                      <strong className="font-medium text-foreground">
                        Only select repositories
                      </strong>{" "}
                      → <span className="font-mono text-foreground">{GH_REPO}</span>.
                    </li>
                    <li>
                      Permissions, all{" "}
                      <strong className="font-medium text-foreground">
                        Read and write
                      </strong>
                      : <strong className="font-medium text-foreground">Contents</strong>,{" "}
                      <strong className="font-medium text-foreground">
                        Pull requests
                      </strong>
                      , and{" "}
                      <strong className="font-medium text-foreground">Issues</strong>.
                      Leave everything else as no access.
                    </li>
                    <li>Set an expiry, generate, and paste the token above.</li>
                  </ol>
                </CollapsibleContent>
              </Collapsible>
            </div>
          )}

          {diagnosticList}
        </div>
      )}

      {tab === "evidence" && (
        <div className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
          <SettingsFields
            order="openalex-first"
            tavilyNote="Sends guideline search terms to api.tavily.com, restricted to guideline domains. Optional — lifts the keyless rate limit."
          />

          <Separator />

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="evidence-pubmed-email"
                className="text-sm font-medium leading-none text-foreground"
              >
                Email for PubMed
              </label>
              <span
                className={cn(
                  "text-xs",
                  pubmedEmail.trim()
                    ? "text-[var(--done)] font-medium"
                    : "text-muted-foreground",
                )}
              >
                {pubmedEmail.trim() ? "Saved locally" : "Optional"}
              </span>
            </div>
            <Input
              id="evidence-pubmed-email"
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
            <p className="text-xs leading-relaxed text-muted-foreground">
              Sent only with NCBI PubMed / Europe PMC requests as recommended
              contact metadata.
            </p>
          </div>
        </div>
      )}

      {tab === "copilot" && (
        <div className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
          <p className="text-xs leading-relaxed text-muted-foreground">
            Context chips show exactly what is sent to{" "}
            <span className="font-mono text-foreground">openrouter.ai</span>.
            Replies never edit a note automatically.
          </p>
          <Separator />
          <CopilotSettingsFields
            settings={copilotSettings}
            onChange={onCopilotSettingsChange}
          />
        </div>
      )}

      {tab === "shortcut" && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-foreground">
                Shortcut URL template
              </span>
              <ShadcnButton
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  void copyText(template).then((ok) => {
                    setCopiedTemplate(ok);
                    window.setTimeout(() => setCopiedTemplate(false), 2500);
                  })
                }
              >
                {copiedTemplate ? (
                  <>
                    <Check className="size-3.5 text-[var(--done)]" aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" aria-hidden="true" />
                    Copy template
                  </>
                )}
              </ShadcnButton>
            </div>
            <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-md bg-muted/60 px-3 py-2.5 font-mono text-xs leading-relaxed text-foreground">
              <code>{template}</code>
            </pre>
          </div>

          <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm leading-relaxed text-muted-foreground">
            <li>
              iPhone: open{" "}
              <strong className="font-medium text-foreground">Shortcuts</strong>{" "}
              → new shortcut →{" "}
              <strong className="font-medium text-foreground">Receive</strong>{" "}
              URLs and text from the Share Sheet.
            </li>
            <li>
              Add a{" "}
              <strong className="font-medium text-foreground">URL</strong> step
              with the template above, replacing{" "}
              <span className="font-mono text-foreground">[Title]</span>,{" "}
              <span className="font-mono text-foreground">[Text]</span>, and{" "}
              <span className="font-mono text-foreground">[URL]</span> with
              URL-encoded Shortcut Input variables, then{" "}
              <strong className="font-medium text-foreground">Open URL</strong>.
            </li>
            <li>
              Sharing opens the capture sheet prefilled so you can pick the
              note and review.
            </li>
          </ol>
        </div>
      )}
    </section>
  );
}
