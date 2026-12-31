import {
  NodeId,
  ProviderSessionId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

const threadId = ThreadId.make("thread");
const at = DateTime.makeUnsafe("2026-12-31T00:00:00Z");

/** A thread waiting on two questions: one choice, and one multi-select. */
export function pendingQuestionProjection(
  capability: "message" | "live" | "not_resumable" = "message",
  requestId = "ask",
) {
  const request: OrchestrationV2RuntimeRequest = {
    id: RuntimeRequestId.make(requestId),
    nodeId: NodeId.make("node"),
    providerTurnId: null,
    nativeRequestRef: null,
    kind: "user_input",
    status: "pending",
    responseCapability:
      capability === "message"
        ? { type: "message" }
        : capability === "live"
          ? { type: "live", providerSessionId: ProviderSessionId.make("session") }
          : { type: "not_resumable", reason: "The session is gone." },
    createdAt: at,
    resolvedAt: null,
  };
  const item: OrchestrationV2TurnItem = {
    id: TurnItemId.make("question-item"),
    threadId,
    runId: null,
    nodeId: NodeId.make("node"),
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "completed",
    title: null,
    startedAt: at,
    completedAt: at,
    updatedAt: at,
    type: "user_input_request",
    requestId: request.id,
    questions: [
      {
        id: "plan",
        header: "Plan",
        question: "Which plan?",
        options: [
          { label: "Plan A", value: "plan-a", description: "The short one" },
          { label: "Plan B", value: "plan-b", description: "The long one" },
        ],
      },
      {
        id: "checks",
        header: "Checks",
        question: "Which checks?",
        multiSelect: true,
        options: [
          { label: "Lint", value: "lint", description: "Lint" },
          { label: "Types", value: "types", description: "Types" },
        ],
      },
    ],
  };
  return {
    runs: [],
    messages: [],
    runtimeRequests: [request],
    turnItems: [item],
    visibleTurnItems: [
      {
        position: 1,
        visibility: "local" as const,
        sourceThreadId: threadId,
        sourceItemId: item.id,
        item,
      },
    ],
  };
}
