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
    retry,
    stop,
    clearThread,
    clearSelection,
    sessionCostUsd,
  } = copilot;
  const [draft, setDraft] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  /* Stick to the bottom only while the reader is already there —
   * streaming tokens must not steal a scrolled-up reading position.
   * A fresh user turn always scrolls (the reader just sent it). */
  const stickToBottomRef = useRef(true);
  const prevTurnCountRef = useRef(thread.turns.length);
  /* Screen-reader announcement: completion only. The turns list is
   * NOT a live region, so streamed tokens never flood AT. */
  const [announcement, setAnnouncement] = useState("");
  const wasStreamingRef = useRef(thread.streaming);
  const hasKey = settings.apiKey.trim().length > 0;
  const sentParts = context ? contextSummary(context, toggles) : [];
  const titleOnly = toggles.note && !!context && !context.noteBody;

  useEffect(() => {
    const list = listRef.current;
    const last = thread.turns[thread.turns.length - 1];
    const freshUserTurn =
      thread.turns.length > prevTurnCountRef.current && last?.role === "user";
    prevTurnCountRef.current = thread.turns.length;
    if (list && (stickToBottomRef.current || freshUserTurn))
      list.scrollTop = list.scrollHeight;
  }, [thread.turns]);

  useEffect(() => {
    if (wasStreamingRef.current && !thread.streaming) {
      const last = [...thread.turns].reverse().find((t) => t.role === "assistant");
      setAnnouncement(
        last?.error
          ? "Copilot reply failed. Retry is available on the error."
          : last?.stopped
            ? "Copilot stopped."
            : "Copilot reply complete.",
      );
    }
    wasStreamingRef.current = thread.streaming;
  }, [thread.streaming, thread.turns]);

  const toggle = (key: keyof CopilotContextToggles) =>
    setToggles({ ...toggles, [key]: !toggles[key] });

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!draft.trim() || thread.streaming) return;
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
          context?.noteBody ? "Note (full text)" : "Note title only (body not loaded)",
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
      <p className="copilot-sends">
        {sentParts.length
          ? `Sends: ${sentParts.join(" · ")}`
          : "Sends: your message only"}
      </p>
      {titleOnly && (
        <p className="copilot-title-only">
          Note body not loaded — Send includes the note title only,
          not the note text.
        </p>
      )}
      <p className="sr-only" role="status">{announcement}</p>

      <div
        className="copilot-turns"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottomRef.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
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
                <p className="copilot-turn-meta">
                  Thinking…
                </p>
              ) : null}
              {turn.stopped && (
                <p className="copilot-turn-meta">Stopped.</p>
              )}
              {turn.error && (
                <>
                  <p className="form-error" role="alert">
                    {turn.error}
                  </p>
                  {!thread.streaming && (
                    <div className="copilot-turn-actions">
                      <Button
                        variant="quiet"
                        type="button"
                        aria-label="Retry last Copilot question"
                        onClick={() => void retry()}
                      >
                        Retry
                      </Button>
                    </div>
                  )}
                </>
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
        <div className="copilot-form-actions">
          {thread.streaming ? (
            <Button variant="quiet" type="button" onClick={stop}>
              Stop
            </Button>
          ) : (
            <Button
              variant="primary"
              type="submit"
              disabled={!draft.trim() || !context}
              aria-label={
                titleOnly
                  ? "Send (note title only — body not loaded)"
                  : undefined
              }
            >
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
