import {
  turnItemDetailRevision,
  turnItemNeedsDetailFetch,
  turnItemOutputText,
} from "@t3tools/client-runtime/work-log/item-detail";
import { createQuestionHistoryProjector } from "@t3tools/client-runtime/state/thread-requests";
import {
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2UserMessageInputIntent,
  orchestrationV2RunWorkStartedAt,
} from "@t3tools/contracts/orchestrationV2";
import { fileBasename } from "@t3tools/shared/path";
import {
  classifyToolActivity,
  collectToolFilePaths,
  dynamicToolTitle,
  formatReadToolLabel,
} from "@t3tools/shared/toolActivity";
import * as DateTime from "effect/DateTime";

import type { ChatItem, Delivery, StepKind, TimelineSource, ToolStep } from "./timeline";

type Projection = Pick<
  OrchestrationV2ThreadProjection,
  "runs" | "messages" | "visibleTurnItems" | "runtimeRequests"
>;
type TurnItem = Projection["visibleTurnItems"][number]["item"];

const RUNNING_ITEM = ["pending", "running", "waiting"];
const MAX_LABEL = 90;
const MAX_INPUT = 4_000;

const firstLine = (text: string) => {
  const line = text.split("\n")[0] ?? "";
  return line.length > MAX_LABEL ? `${line.slice(0, MAX_LABEL - 1)}…` : line;
};

const clip = (text: string) => (text.length > MAX_INPUT ? `${text.slice(0, MAX_INPUT)}…` : text);

const toolInput = (json: string) => (json === "null" || json === "{}" ? null : clip(json));

/** The icon family of a tool call, which T3 decides from the call's name and kind. */
function dynamicToolFamily(item: Extract<TurnItem, { type: "dynamic_tool" }>): StepKind {
  const name = item.toolName?.replace(/^mcp__t3-code__/, "") ?? "";
  switch (
    classifyToolActivity({
      itemType: item.type,
      data: { toolName: name, kind: name.toLowerCase() },
    })
  ) {
    case "command":
      return "command";
    case "read":
      return "read";
    case "file_change":
      return "edit";
    case "search":
      return "search";
    case "other":
      return "tool";
  }
}

/** What a tool call is called: the skill it runs, the files it reads, or else its name. */
function dynamicToolLabel(
  item: Extract<TurnItem, { type: "dynamic_tool" }>,
  family: StepKind,
): string {
  const name = item.toolName?.replace(/^mcp__t3-code__/, "") ?? "Tool call";
  const title = dynamicToolTitle(item.toolName, item.input);
  if (title !== undefined) return title;
  const [first, ...more] = collectToolFilePaths({ input: item.input });
  return family === "read" && first !== undefined
    ? formatReadToolLabel(fileBasename(first), more.length)
    : name;
}

function toolStep(item: TurnItem): ToolStep | null {
  const base = {
    id: item.id,
    running: RUNNING_ITEM.includes(item.status),
    failed: item.status === "failed",
    exitCode: null,
    file: null,
    output: null,
    outputRef: null,
  };
  const ref = {
    threadId: item.threadId,
    itemId: item.id,
    revision: turnItemDetailRevision(item),
  };
  switch (item.type) {
    case "dynamic_tool": {
      const family = dynamicToolFamily(item);
      return {
        ...base,
        label: dynamicToolLabel(item, family),
        family,
        input: toolInput(JSON.stringify(item.input ?? null, null, 2)),
        output: turnItemOutputText(item),
        outputRef: turnItemNeedsDetailFetch(item) ? ref : null,
      };
    }
    case "command_execution":
      return {
        ...base,
        failed: base.failed || item.outputIndicatesFailure === true,
        label: `$ ${firstLine(item.input)}`,
        family: "command",
        input: clip(item.input),
        exitCode: item.exitCode ?? null,
        output: turnItemOutputText(item),
        outputRef: turnItemNeedsDetailFetch(item) ? ref : null,
      };
    case "file_change":
      return {
        ...base,
        label: `Edited ${fileBasename(item.fileName)}`,
        family: "edit",
        input: null,
        file: {
          name: item.fileName,
          additions: item.additions ?? null,
          deletions: item.deletions ?? null,
        },
        output: base.failed ? item.diffStr?.trim() || null : null,
        outputRef: base.failed ? null : ref,
      };
    case "subagent":
      return {
        ...base,
        label: `Agent: ${firstLine(item.prompt)}`,
        family: "agent",
        input: clip(item.prompt),
        output: item.result,
      };
    default:
      return null;
  }
}

/** A question the agent asked and what came of it. */
function questionHistory(
  item: Extract<TurnItem, { type: "user_input_request" }>,
  /** From the request: a question that outlives its turn has a completed item while it waits. */
  pending: boolean,
): string {
  const answers = item.questionAnswer?.answers;
  const unanswered = pending ? "Waiting for your answer" : "Closed without an answer";
  return item.questions
    .map((question) => {
      const given = answers?.[question.id];
      const answer = (given === undefined ? [] : Array.isArray(given) ? given : [given])
        .map(String)
        .map((value) => question.options.find((option) => option.value === value)?.label ?? value);
      const outcome = answers === undefined ? unanswered : `Answer: ${answer.join(", ") || "none"}`;
      return `Question: ${question.question}\n${outcome}`;
    })
    .join("\n\n");
}

const PENDING_DELIVERY = {
  turn_start: "delivered",
  queued_turn: "queued",
  steer: "steering",
  promoted_queued_to_steer: "steering",
} as const satisfies Record<OrchestrationV2UserMessageInputIntent, Delivery>;

/** How far a user message has got: still held by the engine as queued or steering, or delivered. */
export const userDelivery = (item: {
  readonly status: string;
  readonly inputIntent: OrchestrationV2UserMessageInputIntent;
}): Delivery => (item.status === "pending" ? PENDING_DELIVERY[item.inputIntent] : "delivered");

function chatItem(item: TurnItem): ChatItem | null {
  const step = toolStep(item);
  if (step !== null) return { kind: "tool", ...step };
  switch (item.type) {
    case "user_message":
      return {
        kind: "user",
        id: item.id,
        messageId: item.messageId,
        text: item.text,
        textOmitted: item.textOmitted === true,
        delivery: userDelivery(item),
      };
    case "assistant_message":
      return {
        kind: "assistant",
        id: item.id,
        messageId: item.messageId,
        runId: item.runId,
        text: item.text,
        textOmitted: item.textOmitted === true,
        streaming: item.streaming,
      };
    case "error":
      return { kind: "notice", id: item.id, text: item.failure.message, error: true };
    case "system_notice":
      return { kind: "notice", id: item.id, text: item.message, error: item.level === "error" };
    case "compaction":
      return { kind: "notice", id: item.id, text: "Context compacted", error: false };
    default:
      return null;
  }
}

// A streamed token replaces one turn item, so the others keep the chat item made for them.
const chatItems = new WeakMap<TurnItem, ChatItem | null>();
function chatItemOf(item: TurnItem): ChatItem | null {
  const kept = chatItems.get(item);
  if (kept !== undefined) return kept;
  const made = chatItem(item);
  chatItems.set(item, made);
  return made;
}

// A request answered without attachments keeps its answers on the request, not on the item.
const withAnswers = createQuestionHistoryProjector();

/** A thread projection as the chat reads it: its turn items in order, with the ones the chat does not draw dropped. */
export function timelineSource(projection: Projection): TimelineSource {
  const pending = new Set<string>(
    projection.runtimeRequests.flatMap(({ id, status }) => (status === "pending" ? [id] : [])),
  );
  // Read on every build, since a request can close without its item changing.
  const questionItem = (item: Extract<TurnItem, { type: "user_input_request" }>): ChatItem => ({
    kind: "notice",
    id: item.id,
    text: questionHistory(item, pending.has(item.requestId)),
    error: false,
  });
  return {
    runs: projection.runs.map((run) => ({
      id: run.id,
      status: run.status,
      startedAt: DateTime.toEpochMillis(orchestrationV2RunWorkStartedAt(run)),
    })),
    messages: projection.messages.map((message) => ({
      id: message.id,
      text: message.text,
      createdAt: DateTime.toEpochMillis(message.createdAt),
    })),
    items: withAnswers(projection)
      .toSorted((a, b) => a.position - b.position)
      .flatMap(({ item }) =>
        item.type === "user_input_request" ? questionItem(item) : (chatItemOf(item) ?? []),
      ),
  };
}

const isDelegateCall = (item: TurnItem) =>
  item.type === "dynamic_tool" && item.toolName?.endsWith("delegate_task") === true;

/** The engine's first line on why the newest finished `delegate_task` call failed, or null when it went through. */
export function lastDelegateFailure(projection: Pick<Projection, "visibleTurnItems">) {
  let last: Projection["visibleTurnItems"][number] | undefined;
  for (const entry of projection.visibleTurnItems) {
    if (!isDelegateCall(entry.item) || RUNNING_ITEM.includes(entry.item.status)) continue;
    if (last === undefined || entry.position >= last.position) last = entry;
  }
  if (last?.item.status !== "failed") return null;
  return firstLine(turnItemOutputText(last.item)?.trim() ?? "") || "The engine gave no reason.";
}
