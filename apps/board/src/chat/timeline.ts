import type { MessageId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";

import type { PickerValue } from "../domain/picker";

/** Where a user message stands on its way to the orchestrator, which the bubble shows until it is delivered. */
export type Delivery = "sending" | "queued" | "steering" | "delivered" | "failed";

export type StepKind = "command" | "read" | "edit" | "search" | "agent" | "tool";

/** Where the engine keeps the output of a call it left out of the thread, which the work log fetches on open. */
export interface OutputRef {
  readonly threadId: ThreadId;
  readonly itemId: TurnItemId;
  readonly revision: string;
}

export interface ToolStep {
  readonly id: string;
  readonly label: string;
  readonly running: boolean;
  readonly failed: boolean;
  readonly family: StepKind;
  /** What the call was given: the shell command, the agent's prompt, or a tool's input as JSON. */
  readonly input: string | null;
  readonly exitCode: number | null;
  /** The file an edit changed, with its line counts. */
  readonly file: {
    readonly name: string;
    /** Absent when the engine did not count the lines. */
    readonly additions: number | null;
    readonly deletions: number | null;
  } | null;
  /** What the call printed, or why a failed edit failed, when the engine sent it with the item. */
  readonly output: string | null;
  readonly outputRef: OutputRef | null;
}

export type TimelineRow =
  | {
      readonly kind: "user";
      readonly id: string;
      readonly text: string;
      /** When the thread recorded the message, in epoch milliseconds. */
      readonly at: number | null;
      readonly delivery: Delivery;
    }
  | {
      readonly kind: "assistant";
      readonly id: string;
      readonly text: string;
      readonly streaming: boolean;
      readonly at: number | null;
      /** When the reply's turn began, for the elapsed time of one still running. */
      readonly turnStartedAt: number | null;
    }
  | { readonly kind: "work"; readonly id: string; readonly steps: ReadonlyArray<ToolStep> }
  | {
      readonly kind: "notice";
      readonly id: string;
      readonly text: string;
      readonly error: boolean;
    };

/** What the chat reads of a thread's turn items, in the order they happened. */
export type ChatItem =
  | {
      readonly kind: "user";
      readonly id: string;
      readonly messageId: string;
      readonly text: string;
      /** The engine left the text out because the thread's message holds it. */
      readonly textOmitted: boolean;
      readonly delivery: Delivery;
    }
  | {
      readonly kind: "assistant";
      readonly id: string;
      readonly messageId: string;
      readonly runId: string | null;
      readonly text: string;
      readonly textOmitted: boolean;
      readonly streaming: boolean;
    }
  | ({ readonly kind: "tool" } & ToolStep)
  | {
      readonly kind: "notice";
      readonly id: string;
      readonly text: string;
      readonly error: boolean;
    };

/** The parts of a thread that the chat reads. */
export interface TimelineSource {
  readonly runs: ReadonlyArray<{
    readonly id: string;
    readonly status: string;
    readonly startedAt: number | null;
  }>;
  readonly messages: ReadonlyArray<{
    readonly id: string;
    readonly text: string;
    readonly createdAt: number;
  }>;
  readonly items: ReadonlyArray<ChatItem>;
}

const LIVE_RUN = ["preparing", "queued", "starting", "running", "waiting"];

/** Whether the thread's latest run is still going, which is when Stop replaces Send. */
export const isRunLive = (projection: {
  readonly runs: ReadonlyArray<{ readonly status: string }>;
}): boolean => LIVE_RUN.includes(projection.runs.at(-1)?.status ?? "");

/** A message's text, read from the thread's messages when the engine left it out of the item. */
export const userText = (
  source: Pick<TimelineSource, "messages">,
  item: { messageId: string; text: string; textOmitted: boolean },
): string =>
  item.textOmitted
    ? (source.messages.find((message) => message.id === item.messageId)?.text ?? "")
    : item.text;

/**
 * The thread as chat rows: the user's messages, the orchestrator's replies, and each stretch of tool
 * calls folded into one row. A user message or reply whose text the engine left out is read from the
 * thread's messages.
 */
export function timelineRows(projection: TimelineSource): ReadonlyArray<TimelineRow> {
  const messages = new Map(projection.messages.map((message) => [message.id, message]));
  const startedAt = new Map(projection.runs.map((run) => [run.id, run.startedAt]));
  const textOf = (item: { messageId: string; text: string; textOmitted: boolean }) =>
    item.textOmitted ? (messages.get(item.messageId)?.text ?? "") : item.text;

  const createdAt = (item: { messageId: string }) =>
    messages.get(item.messageId)?.createdAt ?? null;

  const live = isRunLive(projection);
  const rows: TimelineRow[] = [];
  let steps: ToolStep[] = [];
  for (const item of projection.items) {
    switch (item.kind) {
      case "tool": {
        if (rows.at(-1)?.kind !== "work") {
          steps = [];
          rows.push({ kind: "work", id: item.id, steps });
        }
        steps.push(item);
        break;
      }
      case "user":
        // A steer waits in the strip only while its turn is live; after that the thread shows it.
        if (item.delivery === "queued" || (item.delivery === "steering" && live)) break;
        rows.push({
          kind: "user",
          id: item.id,
          text: textOf(item),
          at: createdAt(item),
          delivery: item.delivery,
        });
        break;
      case "assistant": {
        const text = textOf(item);
        rows.push({
          kind: "assistant",
          id: item.id,
          text,
          streaming: item.streaming,
          at: createdAt(item),
          turnStartedAt: item.runId === null ? null : (startedAt.get(item.runId) ?? null),
        });
        break;
      }
      case "notice":
        rows.push(item);
        break;
    }
  }

  const ended = projection.runs.at(-1);
  if (ended?.status === "interrupted" || ended?.status === "cancelled") {
    rows.push({ kind: "notice", id: `${ended.id}:stopped`, text: "Stopped", error: false });
  }
  return rows;
}

const sameSteps = (last: ReadonlyArray<ToolStep>, next: ReadonlyArray<ToolStep>) =>
  last.length === next.length && next.every((step, at) => step === last[at]);

function sameRow(last: TimelineRow, next: TimelineRow): boolean {
  if (last.kind === "work") return next.kind === "work" && sameSteps(last.steps, next.steps);
  const before = new Map<string, unknown>(Object.entries(last));
  const after = Object.entries(next);
  return after.length === before.size && after.every(([key, value]) => value === before.get(key));
}

/** Builds a thread's rows again and again, keeping each row that did not change, so a streamed token renders one row. */
export function createTimeline() {
  let last = new Map<string, TimelineRow>();
  return (source: TimelineSource): ReadonlyArray<TimelineRow> => {
    const rows = timelineRows(source).map((row) => {
      const before = last.get(row.id);
      return before !== undefined && sameRow(before, row) ? before : row;
    });
    last = new Map(rows.map((row) => [row.id, row]));
    return rows;
  };
}

/** The thread's first message is the orchestrator's brief, which the chat folds. With older turns unloaded, the first row is not it. */
export const isBrief = (row: TimelineRow, index: number, hasMoreHistory: boolean): boolean =>
  !hasMoreHistory && index === 0 && row.kind === "user";

/** A message the user sent that the engine has not echoed yet. */
export interface PendingSend {
  readonly threadId: string;
  readonly messageId: MessageId;
  readonly text: string;
  readonly files: ReadonlyArray<File>;
  readonly fresh: boolean;
  readonly shown: PickerValue;
  readonly overridden: boolean;
  readonly state:
    | { readonly kind: "sending" }
    | { readonly kind: "failed"; readonly error: string };
}

/** The sends whose message the thread does not hold yet; the same array when every one is still pending. */
export function pendingSends(
  source: TimelineSource,
  sends: ReadonlyArray<PendingSend>,
): ReadonlyArray<PendingSend> {
  if (sends.length === 0) return sends;
  const echoed = new Set(
    source.items.flatMap((item) => (item.kind === "user" ? [item.messageId] : [])),
  );
  const kept = sends.filter((send) => !echoed.has(send.messageId));
  return kept.length === sends.length ? sends : kept;
}

/** A send drawn as the user row it becomes once the engine echoes it. */
export const pendingRow = (send: PendingSend): TimelineRow => ({
  kind: "user",
  id: send.messageId,
  text: send.text,
  at: null,
  delivery: send.state.kind,
});
