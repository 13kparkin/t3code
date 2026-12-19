import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts";
import type { AtomRegistry } from "effect/reactivity";
import { type RefObject, useState } from "react";

import { failureText } from "../settings/failureText";
import { editQueued } from "../state/threads";
import { editTarget, queuedEditSubmitText, type QueueRow } from "./queue";

export interface ActiveQueuedEdit {
  readonly runId: RunId;
  readonly stashedDraft: string;
}

/** Manages in-place editing of a queued text message without dropping unsent drafts. */
export function useQueuedEdit(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly connected: boolean;
  readonly draft: string;
  readonly setDraft: (text: string) => void;
  readonly setCursor: (cursor: number) => void;
  readonly setClosedFor: (value: string | null) => void;
  readonly setError: (message: string | null) => void;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const [editing, setEditing] = useState<ActiveQueuedEdit | null>(null);

  const restoreDraft = (stashed: string) => {
    input.setDraft(stashed);
    input.setCursor(stashed.length);
    setEditing(null);
  };

  const beginEdit = (row: QueueRow) => {
    const target = editTarget(row);
    if (target === null) return;
    input.setError(null);
    const stashedDraft = editing === null ? input.draft : editing.stashedDraft;
    setEditing({ runId: target.runId, stashedDraft });
    input.setDraft(target.text);
    input.setCursor(target.text.length);
    input.setClosedFor(null);
    input.textareaRef.current?.focus();
  };

  const cancelEdit = () => {
    if (editing === null) return;
    restoreDraft(editing.stashedDraft);
    input.setError(null);
    input.textareaRef.current?.focus();
  };

  const saveEdit = async () => {
    if (editing === null) return;
    const text = queuedEditSubmitText(input.draft);
    if (text === null) return;
    if (!input.connected) {
      input.setError("Not connected to the engine. Your edit is kept.");
      return;
    }
    input.setError(null);
    const result = await runAtomCommand(
      input.registry,
      editQueued,
      {
        environmentId: input.environmentId,
        input: { threadId: input.threadId, runId: editing.runId, text },
      },
      { reportFailure: false },
    );
    if (result._tag !== "Success") {
      input.setError(failureText(result));
      return;
    }
    restoreDraft(editing.stashedDraft);
  };

  const clearIfEditing = (runId: RunId) => {
    if (editing?.runId === runId) restoreDraft(editing.stashedDraft);
  };

  return { editing, beginEdit, cancelEdit, saveEdit, clearIfEditing };
}
