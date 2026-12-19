/* Copilot section of the right sidebar (same full-page drawer on
 * phone): chat about the open note, with context chips showing
 * exactly what a send includes. Replies are suggestion-only —
 * Copy, or Insert at cursor / Append, which open the editor draft
 * for review; nothing writes to the note or GitHub from here. */
import "./copilot.css";
import { copyText } from "../../app/helpers";
import { Markdown } from "../../markdown";
import { Button, Chip, ConfirmButton } from "../../ui/primitives";
import { CopilotSettingsFields } from "./copilot-settings";
import {
  type CopilotContextToggles,
  type InsertMode,
  contextSummary,
  formatUsage,
} from "./openrouter";
import type { CopilotApi, CopilotTurn } from "./use-copilot";
import { useEffect, useRef, useState, type FormEvent } from "react";

function TurnActions({
  turn,
  onInsert,
}: {
  turn: CopilotTurn;
  onInsert: (mode: InsertMode, text: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  if (!turn.text.trim()) return null;
  return (
    <div className="copilot-turn-actions">
      <Button
        variant="text"
        type="button"
        onClick={() =>
          void copyText(turn.text).then((ok) => {
            setCopied(ok);
            window.setTimeout(() => setCopied(false), 2500);
          })
        }
      >
        {copied ? "Copied" : "Copy"}
      </Button>
      <Button
        variant="text"
        type="button"
        onClick={() => onInsert("cursor", turn.text)}
      >
        Insert at cursor
      </Button>
      <Button
        variant="text"
        type="button"
        onClick={() => onInsert("append", turn.text)}
      >
        Append to note
      </Button>
    </div>
  );
}

export function CopilotPanel({
  copilot,
  noteTitle,
  onInsert,
}: {
  copilot: CopilotApi;
  noteTitle: string;
  onInsert: (mode: InsertMode, text: string) => void;
}) {
  const {
    settings,
    setSettings,
    toggles,
    setToggles,
    context,
    thread,
    send,
    stop,
    clearThread,
    clearSelection,
    sessionCostUsd,
  } = copilot;
  const [draft, setDraft] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [inputError, setInputError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const hasKey = settings.apiKey.trim().length > 0;
  const sentParts = context ? contextSummary(context, toggles) : [];

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [thread.turns]);

  const toggle = (key: keyof CopilotContextToggles) =>
    setToggles({ ...toggles, [key]: !toggles[key] });

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!draft.trim()) {
      setInputError("Write a question first.");
      return;
    }
    setInputError(null);
    const question = draft;
    setDraft("");
    void send(question, sentParts);
  };

  if (!hasKey && !showSettings) {
    return (
      <div className="copilot-panel">
        <p className="side-empty">
          Chat with an AI about “{noteTitle}” — ask questions, check
          wording, draft sections. Bring your own OpenRouter key; the
          note is sent only when you tap Send, and replies never edit
          the note by themselves.
        </p>
        <ol className="gh-steps">
          <li>
            Create a key at <b>openrouter.ai/keys</b> and add a small
            credit balance.
          </li>
          <li>Paste it below. It stays in this browser only.</li>
          <li>Pick a model, or keep the default.</li>
        </ol>
        <CopilotSettingsFields settings={settings} onChange={setSettings} />
        <p className="copilot-warning">
          No patient data: never paste identifiable patient details
          into Copilot.
        </p>
      </div>
    );
  }

  const chip = (
    key: keyof CopilotContextToggles,
    label: string,
    disabled = false,
  ) => (
    <Chip
      key={key}
      disabled={disabled}
      aria-pressed={toggles[key] && !disabled}
      onClick={() => toggle(key)}
    >
      {label}
    </Chip>
  );

  return (
    <div className="copilot-panel">
      <div
        className="copilot-chips"
        role="group"
        aria-label="Context sent with your message"
      >
        {chip(
          "note",
          context?.noteBody ? "Note (full text)" : "Note (not loaded)",
        )}
        {chip(
          "selection",
          context?.selection
            ? `Selection (${context.selection.length} chars)`
            : "Selection (none)",
          !context?.selection,
        )}
        {chip(
          "basket",
          `Basket (${context?.basket.length ?? 0})`,
          !context?.basket.length,
        )}
        {chip(
          "linked",
          `Linked (${context?.linked.length ?? 0})`,
          !context?.linked.length,
        )}
        {context?.selection && (
          <Button variant="text" type="button" onClick={clearSelection}>
            Clear selection
          </Button>
        )}
      </div>
      <p className="copilot-sends" aria-live="polite">
        {sentParts.length
          ? `Sends: ${sentParts.join(" · ")}`
          : "Sends: your message only"}
      </p>

      <div className="copilot-turns" ref={listRef} aria-live="polite">
        {thread.turns.length === 0 && (
          <p className="side-empty">
            Ask about this note — e.g. “What is missing for a GP
            audience?” or “Tighten the management section.” Select
            text in the note first to ask about that passage.
          </p>
        )}
        {thread.turns.map((turn) =>
          turn.role === "user" ? (
            <div key={turn.id} className="copilot-turn is-user">
              <p className="copilot-turn-text">{turn.text}</p>
              {turn.sentContext && turn.sentContext.length > 0 && (
                <p className="copilot-turn-meta">
                  Sent with: {turn.sentContext.join(" · ")}
                </p>
              )}
            </div>
          ) : (
            <div key={turn.id} className="copilot-turn is-assistant">
              {turn.text ? (
                <Markdown source={turn.text} className="copilot-md" />
              ) : thread.streaming ? (
                <p className="copilot-turn-meta" role="status">
                  Thinking…
                </p>
              ) : null}
              {turn.stopped && (
                <p className="copilot-turn-meta">Stopped.</p>
              )}
              {turn.error && (
                <p className="form-error" role="alert">
                  {turn.error}
                </p>
              )}
              {turn.model && turn.usage && (
                <p className="copilot-turn-meta">
                  {formatUsage(turn.usage, turn.model)}
                </p>
              )}
              {!thread.streaming && (
                <TurnActions turn={turn} onInsert={onInsert} />
              )}
            </div>
          ),
        )}
      </div>

      <form className="copilot-form" onSubmit={submit}>
        <label className="ui-field-label" htmlFor="copilot-input">
          Ask Copilot about this note
        </label>
        <textarea
          id="copilot-input"
          className="copilot-input"
          value={draft}
          rows={3}
          placeholder="Ask, or ask for draft text to insert…"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        {inputError && <p className="form-error">{inputError}</p>}
        <div className="copilot-form-actions">
          {thread.streaming ? (
            <Button variant="quiet" type="button" onClick={stop}>
              Stop
            </Button>
          ) : (
            <Button variant="primary" type="submit">
              Send
            </Button>
          )}
          {thread.turns.length > 0 && !thread.streaming && (
            <ConfirmButton
              variant="text"
              danger
              type="button"
              confirmLabel="Clear chat? Tap again"
              onConfirm={clearThread}
            >
              Clear chat
            </ConfirmButton>
          )}
          <Button
            variant="text"
            type="button"
            aria-expanded={showSettings}
            onClick={() => setShowSettings((v) => !v)}
          >
            {showSettings ? "Hide settings" : "Key & model"}
          </Button>
        </div>
      </form>

      {showSettings && (
        <div className="copilot-settings">
          <CopilotSettingsFields settings={settings} onChange={setSettings} />
        </div>
      )}

      <p className="copilot-meta">
        {settings.model}
        {sessionCostUsd !== null &&
          ` · this chat $${sessionCostUsd.toFixed(4)} so far`}
        {" · replies insert only when you tap Insert/Append, into the "}
        editor draft for your review.
      </p>
      <p className="copilot-warning">
        No patient data: never paste identifiable patient details into
        Copilot.
      </p>
    </div>
  );
}
