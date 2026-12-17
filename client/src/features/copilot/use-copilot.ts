/* Copilot chat state, lifted to the shell so threads survive the
 * sidebar section collapsing, the phone drawer closing, and note
 * switches (one thread per note slug, this session only — chats are
 * never persisted or synced). Also captures the last text selection
 * made inside the note pane, since tapping into the chat box
 * collapses the live selection before Send. */
import type { DisplayNote } from "../../app/types";
import type { EvidenceItem } from "../../evidence";
import { backlinks, outgoingLinks } from "../note/related";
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
} from "./openrouter";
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
      noteSummary: note.summary
        .map(([head, lines]) => `## ${head}\n${lines.join("\n")}`)
        .join("\n\n"),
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

  const send = useCallback(
    async (question: string, sentContext: string[]) => {
      const slug = noteSlugRef.current;
      if (!slug || !context || !question.trim()) return;
      const history: ChatMessage[] = (
        threads[slug]?.turns ?? []
      )
        .filter((turn) => turn.text.trim() && !turn.error)
        .map((turn) => ({ role: turn.role, content: turn.text }));
      const userTurn: CopilotTurn = {
        id: nextTurnId++,
        role: "user",
        text: question.trim(),
        sentContext,
      };
      const assistantId = nextTurnId++;
      patchThread(slug, (t) => ({
        streaming: true,
        turns: [
          ...t.turns,
          userTurn,
          { id: assistantId, role: "assistant", text: "" },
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
            : "Copilot failed unexpectedly. Send again to retry.";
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
    [context, settings, threads, toggles, patchThread],
  );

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
    stop,
    clearThread,
    clearSelection,
    sessionCostUsd: hasCost ? sessionCostUsd : null,
  };
}

export type CopilotApi = ReturnType<typeof useCopilot>;
