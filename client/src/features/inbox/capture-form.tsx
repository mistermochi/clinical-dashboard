/* Moved verbatim from App.tsx (refactor Pass 2): lines 751-969. */
import "./inbox.css";
import { type CaptureInput, type CaptureResult, type DisplayNote, FIELDS, KIND_LABEL_UI } from "../../app/types";
import { type InboxIssue, type InboxKind, similarOpenIssues } from "../../github/inbox";

import { IconArrow, IconFlag, IconLink, IconShield } from "../../ui/icons";
import { Button, Chip, TextArea } from "../../ui/primitives";
import { useEffect, useMemo, useRef, useState } from "react";

export function DuplicateHint({
  question,
  issues,
  busy,
  appendLabel,
  onAppend,
}: {
  question: string;
  issues: InboxIssue[] | null;
  busy: boolean;
  appendLabel: (issue: InboxIssue) => string;
  onAppend: (issue: InboxIssue) => void;
}) {
  const similar = useMemo(
    () => (issues && question.trim().length >= 8 ? similarOpenIssues(question, issues) : []),
    [issues, question],
  );
  if (!similar.length) return null;
  return (
    <div className="dup-hint" aria-live="polite">
      <p>Already in Inbox:</p>
      <ul>
        {similar.map((issue) => (
          <li key={issue.number}>
            <span className="dup-title">
              #{issue.number} {issue.title}
            </span>
            <Button variant="text"
              type="button"
             
              disabled={busy}
              onClick={() => onAppend(issue)}
            >
              {appendLabel(issue)}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Quick capture, built for under ten seconds mid-clinic: question,
 * optional context, high-priority toggle, linked note attached when
 * captured from a note. Submits through the caller's handler, which
 * opens a GitHub issue or queues it offline.
 */
export function CaptureForm({
  note,
  connected,
  issues,
  initialKind = "uncertainty",
  hideKind = false,
  submitLabel,
  secondaryLabel,
  onSecondary,
  onSubmit,
  onAppend,
  onCancel,
  onDirtyChange,
}: {
  note: DisplayNote | null;
  connected: boolean;
  issues: InboxIssue[] | null;
  initialKind?: InboxKind;
  hideKind?: boolean;
  submitLabel?: string;
  secondaryLabel?: string;
  onSecondary?: (input: CaptureInput) => Promise<CaptureResult>;
  onSubmit: (input: CaptureInput) => Promise<CaptureResult>;
  onAppend?: (issue: InboxIssue, input: CaptureInput) => Promise<CaptureResult>;
  onCancel: () => void;
  /** Lets a hosting Sheet guard backdrop/Escape against silent loss. */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [kind, setKind] = useState<InboxKind>(initialKind);
  const [question, setQuestion] = useState("");
  const [context, setContext] = useState("");
  const [priorityHigh, setPriorityHigh] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const questionRef = useRef<HTMLTextAreaElement>(null);
  const formId = useRef(`capture-${Math.random().toString(36).slice(2, 8)}`).current;

  useEffect(() => {
    questionRef.current?.focus();
  }, []);

  const dirty =
    question.trim() !== "" || context.trim() !== "" || priorityHigh || kind !== initialKind;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const input = (): CaptureInput | null => {
    if (!question.trim()) {
      setError("Write the question first.");
      questionRef.current?.focus();
      return null;
    }
    setError(null);
    return {
      kind,
      question: question.trim(),
      context: context.trim(),
      priorityHigh,
      note,
    };
  };

  const run = async (
    action: (value: CaptureInput) => Promise<CaptureResult>,
  ) => {
    const value = input();
    if (!value) return;
    setBusy(true);
    try {
      await action(value);
      onCancel();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save that. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="capture-form"
      onSubmit={(ev) => {
        ev.preventDefault();
        void run(onSubmit);
      }}
    >
      <div className="capture-kind" role="group" aria-label="Capture type">
        {!hideKind &&
          (["uncertainty", "lookup-later"] as InboxKind[]).map((k) => (
          <Chip small
            key={k}
            type="button"
           
            aria-pressed={kind === k}
            onClick={() => setKind(k)}
          >
              {KIND_LABEL_UI[k]}
            </Chip>
          ))}
        {note && (
          <span className="capture-linked">
            {IconLink}
            {note.title}
          </span>
        )}
      </div>
      <label htmlFor={`${formId}-question`}>Question</label>
      <TextArea
        id={`${formId}-question`}
        ref={questionRef}
        value={question}
        {...FIELDS.queueInboxCapture.question}
        onChange={(e) => setQuestion(e.target.value)}
        placeholder="e.g. When to stop metformin before contrast?"
        rows={2}
      />
      <label htmlFor={`${formId}-context`} className="capture-context-label">
        Context <span className="optional">optional</span>
      </label>
      <TextArea
        id={`${formId}-context`}
        value={context}
        {...FIELDS.queueInboxCapture.context}
        onChange={(e) => setContext(e.target.value)}
        placeholder="What you did meanwhile"
        rows={2}
      />
      <p className="deid-note">{IconShield}No patient details.</p>
      {onAppend && (
        <DuplicateHint
          question={question}
          issues={issues}
          busy={busy}
          appendLabel={(issue) => `Append to #${issue.number}`}
          onAppend={(issue) => void run((value) => onAppend(issue, value))}
        />
      )}
      {error && <p className="form-error">{error}</p>}
      <div className="capture-row">
        <Chip small
          type="button"
          className="priority-chip"
          aria-pressed={priorityHigh}
          onClick={() => setPriorityHigh((v) => !v)}
        >
          {IconFlag}High priority
        </Chip>
      </div>
      <div className="u-row">
        <Button variant="text" type="submit" disabled={busy}>
          {busy
            ? "Saving…"
            : (submitLabel ?? (connected ? "Add to Inbox" : "Queue"))}{" "}
          {IconArrow}
        </Button>
        {secondaryLabel && onSecondary && (
          <Button variant="text" quiet
            type="button"
           
            disabled={busy}
            onClick={() => void run(onSecondary)}
          >
            {secondaryLabel}
          </Button>
        )}
        <Button variant="text" quiet
          type="button"
         
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Join stored summary lines back into markdown source for the renderer. */
