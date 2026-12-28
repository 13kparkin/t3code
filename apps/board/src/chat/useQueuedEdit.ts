import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { AtomRegistry } from "effect/reactivity";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";

import { failureText } from "../settings/failureText";
import { editQueued } from "../state/threads";
import {
  type ActiveQueuedEdit,
  editTarget,
  isQueuedRunPresent,
  queuedEditSubmitText,
  type QueueRow,
  reconcileQueuedEditLeave,
  shouldLeaveOnSaveFailure,
  shouldLeaveQueuedEdit,
} from "./queue";

/** Manages in-place editing of a queued text message without dropping unsent drafts. */
export function useQueuedEdit(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly queue: ReadonlyArray<QueueRow>;
  readonly queueLoaded: boolean;
  readonly connected: boolean;
  readonly draft: string;
  readonly setDraft: (text: string) => void;
  readonly setCursor: (cursor: number) => void;
  readonly setClosedFor: (value: string | null) => void;
  readonly setError: (message: string | null) => void;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const [editing, setEditing] = useState<ActiveQueuedEdit | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const queueRef = useRef(input.queue);
  const queueLoadedRef = useRef(input.queueLoaded);
  const draftRef = useRef(input.draft);
  useLayoutEffect(() => {
    queueRef.current = input.queue;
  }, [input.queue]);
  useLayoutEffect(() => {
    queueLoadedRef.current = input.queueLoaded;
  }, [input.queueLoaded]);
  useLayoutEffect(() => {
    draftRef.current = input.draft;
  }, [input.draft]);

  const restoreDraft = (stashed: string) => {
    input.setDraft(stashed);
    input.setCursor(stashed.length);
    setEditing(null);
  };

  const leaveEditing = (active: ActiveQueuedEdit, currentDraft: string) => {
    const recovered = reconcileQueuedEditLeave(active, currentDraft);
    setEditing(null);
    input.setDraft(recovered.draft);
    input.setCursor(recovered.draft.length);
    input.setError(recovered.notice);
  };

  if (shouldLeaveQueuedEdit(editing, input.threadId, input.queue, saving, input.queueLoaded)) {
    leaveEditing(editing, input.draft);
  }

  const beginEdit = (row: QueueRow) => {
    if (savingRef.current) return;
    const target = editTarget(row);
    if (target === null) return;
    if (editing?.runId === target.runId) {
      input.textareaRef.current?.focus();
      return;
    }
    input.setError(null);
    const stashedDraft = editing === null ? input.draft : editing.stashedDraft;
    setEditing({
      threadId: input.threadId,
      runId: target.runId,
      originalText: target.text,
      stashedDraft,
    });
    input.setDraft(target.text);
    input.setCursor(target.text.length);
    input.setClosedFor(null);
    input.textareaRef.current?.focus();
  };

  const cancelEdit = () => {
    if (editing === null || savingRef.current) return;
    restoreDraft(editing.stashedDraft);
    input.setError(null);
    input.textareaRef.current?.focus();
  };

  const saveEdit = async () => {
    if (editing === null || savingRef.current) return;
    if (
      editing.threadId !== input.threadId ||
      (input.queueLoaded && !isQueuedRunPresent(input.queue, editing.runId))
    ) {
      leaveEditing(editing, input.draft);
      return;
    }
    const text = queuedEditSubmitText(input.draft);
    if (text === null) return;
    if (!input.connected) {
      input.setError("Not connected to the engine. Your edit is kept.");
      return;
    }
    const active = editing;
    savingRef.current = true;
    setSaving(true);
    input.setError(null);
    let result;
    try {
      result = await runAtomCommand(
        input.registry,
        editQueued,
        {
          environmentId: input.environmentId,
          input: { threadId: input.threadId, runId: active.runId, text },
        },
        { reportFailure: false },
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
    if (result._tag !== "Success") {
      const message = failureText(result);
      if (
        shouldLeaveOnSaveFailure(message, queueRef.current, active.runId, queueLoadedRef.current)
      ) {
        leaveEditing(active, draftRef.current);
        return;
      }
      input.setError(message);
      return;
    }
    restoreDraft(active.stashedDraft);
  };

  const clearIfEditing = (runId: RunId) => {
    if (savingRef.current) return;
    if (editing?.runId === runId) leaveEditing(editing, draftRef.current);
  };

  return { editing, saving, beginEdit, cancelEdit, saveEdit, clearIfEditing };
}
