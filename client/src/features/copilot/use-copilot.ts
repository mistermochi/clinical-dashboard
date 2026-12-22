/* Copilot chat state, lifted to the shell so threads survive the
 * sidebar section collapsing, the phone drawer closing, and note
 * switches (one thread per note slug, this session only — chats are
 * never persisted or synced). Also captures the last text selection
 * made inside the note pane, since tapping into the chat box
 * collapses the live selection before Send. */
import type { DisplayNote } from "../../app/types";
import type { EvidenceItem } from "../../evidence/types";

import { backlinks, outgoingLinks } from "../../lib/note-links";
import {
  type ChatMessage,
  type CopilotContext,
  type CopilotContextToggles,
  type CopilotSettings,
  type CopilotUsage,
  CopilotError,
  DEFAULT_TOGGLES,
  buildMessages,
  loadCopilotSettings,
  saveCopilotSettings,
  streamChat,
} from "../../lib/openrouter";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export interface CopilotTurn {
  id: number;
  role: "user" | "assistant";
  text: string;
  /** Assistant turns: model + usage once the stream finished. */
  model?: string;
  usage?: CopilotUsage;
  /** Context summary disclosed on the user turn that sent it. */
  sentContext?: string[];
  error?: string;
  stopped?: boolean;
}

interface Thread {
  turns: CopilotTurn[];
  streaming: boolean;
}

let nextTurnId = 1;

export function useCopilot({
  note,
  allNotes,
  basketItems,
}: {
  note: DisplayNote | null;
  allNotes: DisplayNote[];
  basketItems: EvidenceItem[];
}) {
  const [settings, setSettingsState] = useState<CopilotSettings>(() =>
    loadCopilotSettings(),
  );
  const [toggles, setToggles] =
    useState<CopilotContextToggles>(DEFAULT_TOGGLES);
  const [threads, setThreads] = useState<Record<string, Thread>>({});
  const [selection, setSelection] = useState<{ slug: string; text: string }>(
    { slug: "", text: "" },
  );
  const abortRef = useRef<AbortController | null>(null);
  const noteSlug = note?.slug ?? "";
  const noteSlugRef = useRef(noteSlug);
  noteSlugRef.current = noteSlug;

  const setSettings = useCallback((next: CopilotSettings) => {
    setSettingsState(next);
    saveCopilotSettings(next);
  }, []);

  /* Capture selections made in the reading pane only — selections in
   * the sidebar/chat itself must not replace the note selection. */
  useEffect(() => {
    const onSelectionChange = () => {
      const slug = noteSlugRef.current;
      if (!slug) return;
      const sel = window.getSelection();
      const text = sel?.toString().trim() ?? "";
      if (!text || !sel?.anchorNode) return;
      const anchor =
        sel.anchorNode instanceof Element
          ? sel.anchorNode
          : sel.anchorNode.parentElement;
      if (!anchor?.closest(".detail-pane")) return;
      setSelection((prev) =>
        prev.slug === slug && prev.text === text ? prev : { slug, text },
      );
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () =>
      document.removeEventListener("selectionchange", onSelectionChange);
  }, []);

  const context: CopilotContext | null = useMemo(() => {
    if (!note) return null;
    const linkedMap = new Map<string, DisplayNote>();
    for (const linked of [
      ...outgoingLinks(note, allNotes),
      ...backlinks(note, allNotes),
    ])
      if (linked.slug !== note.slug) linkedMap.set(linked.slug, linked);
    return {
      noteTitle: note.title,
      noteBody: note.bodyLoaded && note.body ? note.body : null,
      selection: selection.slug === note.slug ? selection.text : "",
      basket: basketItems.map((item) => ({
        title: item.title,
        journal: item.journal,
        year: item.year,
        url: item.url,
        abstract: item.abstract,
      })),
      linked: [...linkedMap.values()].map((linked) => ({
        title: linked.title,
        body: linked.bodyLoaded && linked.body ? linked.body : null,
      })),
    };
  }, [note, allNotes, basketItems, selection]);

  const thread: Thread = threads[noteSlug] ?? { turns: [], streaming: false };

  const patchThread = useCallback(
    (slug: string, patch: (thread: Thread) => Thread) => {
      setThreads((prev) => ({
        ...prev,
        [slug]: patch(prev[slug] ?? { turns: [], streaming: false }),
      }));
    },
    [],
  );

  /* One stream run. `appendUser` distinguishes a fresh Send (adds
   * the user turn) from Retry (re-runs the last question in place:
   * the failed assistant turn is replaced, the user turn is not
   * duplicated, and history excludes the failed exchange). */
  const runStream = useCallback(
    async (
      slug: string,
      question: string,
      sentContext: string[],
      history: ChatMessage[],
      appendUser: boolean,
    ) => {
      if (!context) return;
      const assistantId = nextTurnId++;
      patchThread(slug, (t) => ({
        streaming: true,
        turns: [
          ...(appendUser
            ? [
                ...t.turns,
                {
                  id: nextTurnId++,
                  role: "user" as const,
                  text: question.trim(),
                  sentContext,
                },
              ]
            : t.turns.slice(0, -1)),
          { id: assistantId, role: "assistant" as const, text: "" },
        ],
      }));
      const controller = new AbortController();
      abortRef.current = controller;
      const patchAssistant = (patch: Partial<CopilotTurn>) =>
        patchThread(slug, (t) => ({
          ...t,
          turns: t.turns.map((turn) =>
            turn.id === assistantId ? { ...turn, ...patch } : turn,
          ),
        }));
      try {
        const result = await streamChat({
          settings,
          messages: buildMessages(context, toggles, history, question.trim()),
          signal: controller.signal,
          onToken: (text) => patchAssistant({ text }),
        });
        patchAssistant({
          text: result.text || "(empty reply)",
          model: result.model,
          usage: result.usage,
        });
      } catch (e) {
        const message =
          e instanceof CopilotError
            ? e.message
            : "Copilot failed unexpectedly. Use Retry to send again.";
        patchAssistant(
          e instanceof CopilotError && e.kind === "aborted"
            ? { stopped: true }
            : { error: message },
        );
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        patchThread(slug, (t) => ({ ...t, streaming: false }));
      }
    },
    [context, settings, toggles, patchThread],
  );

  const send = useCallback(
    async (question: string, sentContext: string[]) => {
      const slug = noteSlugRef.current;
      if (!slug || !context || !question.trim()) return;
      if (threads[slug]?.streaming) return;
      const history: ChatMessage[] = (threads[slug]?.turns ?? [])
        .filter((turn) => turn.text.trim() && !turn.error)
        .map((turn) => ({ role: turn.role, content: turn.text }));
      await runStream(slug, question, sentContext, history, true);
    },
    [context, threads, runStream],
  );

  /* Retry the last question after an error turn — no retyping, no
   * duplicate user turn. No-op unless the thread ends in error. */
  const retry = useCallback(async () => {
    const slug = noteSlugRef.current;
    const current = threads[slug];
    if (!slug || !context || !current || current.streaming) return;
    const last = current.turns[current.turns.length - 1];
    const lastUser = [...current.turns].reverse().find((t) => t.role === "user");
    if (!last || last.role !== "assistant" || !last.error || !lastUser) return;
    const history: ChatMessage[] = current.turns
      .slice(0, current.turns.indexOf(lastUser))
      .filter((turn) => turn.text.trim() && !turn.error)
      .map((turn) => ({ role: turn.role, content: turn.text }));
    await runStream(
      slug,
      lastUser.text,
      lastUser.sentContext ?? [],
      history,
      false,
    );
  }, [context, threads, runStream]);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const clearThread = useCallback(() => {
    const slug = noteSlugRef.current;
    if (slug) patchThread(slug, () => ({ turns: [], streaming: false }));
  }, [patchThread]);

  const clearSelection = useCallback(
    () => setSelection({ slug: "", text: "" }),
    [],
  );

  const sessionCostUsd = thread.turns.reduce(
    (sum, turn) => sum + (turn.usage?.costUsd ?? 0),
    0,
  );
  const hasCost = thread.turns.some(
    (turn) => turn.usage?.costUsd !== null && turn.usage?.costUsd !== undefined,
  );

  return {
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
    sessionCostUsd: hasCost ? sessionCostUsd : null,
  };
}

export type CopilotApi = ReturnType<typeof useCopilot>;
