import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";

import { type PendingSend, type TimelineSource, userText } from "./timeline";

export interface QueueRow {
  readonly key: string;
  readonly messageId: string;
  readonly text: string;
  readonly delivery: "sending" | "queued" | "steering";
  readonly runId: RunId | null;
  readonly editable?: boolean;
}

export interface ActiveQueuedEdit {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly originalText: string;
  readonly stashedDraft: string;
}

export const QUEUED_EDIT_LEFT_NOTICE =
  "That queued message already started or was removed. Your edit is kept in the box.";

/** A queued run has no thread item until it starts, so its rows come from `queued`, not from the items. */
export function queueRows(
  source: TimelineSource,
  queued: ReadonlyArray<{ messageId: string; text: string; runId: RunId; editable?: boolean }>,
  sends: ReadonlyArray<PendingSend>,
  live: boolean,
): ReadonlyArray<QueueRow> {
  const held = queued.map((run): QueueRow => ({
    key: run.messageId,
    messageId: run.messageId,
    text: run.text,
    delivery: "queued",
    runId: run.runId,
    ...(run.editable === false ? { editable: false } : {}),
  }));
  // A steer the finished turn took is no longer waiting, though the engine keeps it pending.
  const steering = source.items.flatMap((item): QueueRow[] =>
    live && item.kind === "user" && item.delivery === "steering"
      ? [
          {
            key: item.messageId,
            messageId: item.messageId,
            text: userText(source, item),
            delivery: "steering",
            runId: null,
          },
        ]
      : [],
  );
  const unechoed = sends.flatMap((send): QueueRow[] =>
    send.state.kind === "sending" && !queued.some((run) => run.messageId === send.messageId)
      ? [
          {
            key: send.messageId,
            messageId: send.messageId,
            text: send.text,
            delivery: "sending",
            runId: null,
          },
        ]
      : [],
  );
  return [...held, ...steering, ...unechoed];
}

export const cancelTarget = (
  row: QueueRow,
): { readonly kind: "run"; readonly runId: RunId } | { readonly kind: "local" } | null => {
  if (row.delivery === "sending") return { kind: "local" };
  return row.delivery === "queued" && row.runId !== null ? { kind: "run", runId: row.runId } : null;
};

export const editTarget = (
  row: QueueRow,
): { readonly runId: RunId; readonly text: string } | null =>
  row.delivery === "queued" && row.runId !== null && row.editable !== false
    ? { runId: row.runId, text: row.text }
    : null;

export const queuedEditSubmitText = (draft: string): string | null => {
  const trimmed = draft.trim();
  return trimmed === "" ? null : trimmed;
};

export const isQueuedRunPresent = (queue: ReadonlyArray<QueueRow>, runId: RunId): boolean =>
  queue.some((row) => row.delivery === "queued" && row.runId === runId);

export const isNotQueuedError = (message: string): boolean => /is not queued/i.test(message);

export const shouldLeaveOnSaveFailure = (
  message: string,
  queue: ReadonlyArray<QueueRow>,
  runId: RunId,
  queueLoaded: boolean,
): boolean => isNotQueuedError(message) || (queueLoaded && !isQueuedRunPresent(queue, runId));

export const shouldLeaveQueuedEdit = (
  editing: ActiveQueuedEdit | null,
  threadId: ThreadId,
  queue: ReadonlyArray<QueueRow>,
  saving: boolean,
  queueLoaded = true,
): editing is ActiveQueuedEdit =>
  editing !== null &&
  !saving &&
  (editing.threadId !== threadId || (queueLoaded && !isQueuedRunPresent(queue, editing.runId)));

export function reconcileQueuedEditLeave(editing: ActiveQueuedEdit, draft: string) {
  if (draft === editing.originalText || draft.trim() === "") {
    return { draft: editing.stashedDraft, notice: null };
  }
  const kept = editing.stashedDraft.trim() === "" ? draft : `${draft}\n\n${editing.stashedDraft}`;
  return { draft: kept, notice: QUEUED_EDIT_LEFT_NOTICE };
}
