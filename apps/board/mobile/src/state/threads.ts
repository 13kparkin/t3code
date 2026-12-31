import type { QuestionCommands } from "@agent-board/app/chat/pendingQuestion";
import {
  cancelQueuedRun,
  editQueuedRun,
  interruptThreadTurn,
  promoteQueuedRun,
  respondToThreadApproval,
  startThreadTurn,
} from "@t3tools/client-runtime/operations";
import { createIssueEnvironmentAtoms } from "@t3tools/client-runtime/state/issues";
import { createEnvironmentCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  createEnvironmentThreadStateAtoms,
  createThreadEnvironmentAtoms,
} from "@t3tools/client-runtime/state/threads";
import {
  type EnvironmentId,
  MessageId,
  type RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { AtomRegistry } from "effect/reactivity";
import * as ExpoCrypto from "expo-crypto";

import { userTurn } from "../chat/chat";
import { commandError, environmentShell, environmentSnapshot } from "../connection/engine";
import { connectionAtomRuntime } from "../connection/runtime";
import type { ForYouEngine } from "../foryou/actions";

const startTurn = createEnvironmentCommand(connectionAtomRuntime, {
  label: "phone:thread:start-turn",
  execute: startThreadTurn,
});

const interruptTurn = createEnvironmentCommand(connectionAtomRuntime, {
  label: "phone:thread:interrupt-turn",
  execute: interruptThreadTurn,
});

const cancelQueued = createEnvironmentCommand(connectionAtomRuntime, {
  label: "phone:thread:cancel-queued-run",
  execute: cancelQueuedRun,
});

const editQueued = createEnvironmentCommand(connectionAtomRuntime, {
  label: "phone:thread:edit-queued-run",
  execute: editQueuedRun,
});

const steerQueued = createEnvironmentCommand(connectionAtomRuntime, {
  label: "phone:thread:promote-queued-run",
  execute: promoteQueuedRun,
});

const respondApproval = createEnvironmentCommand(connectionAtomRuntime, {
  label: "phone:foryou:respond-approval",
  execute: respondToThreadApproval,
});

/** A thread's live state, which the engine streams while it is shown. */
export const environmentThreads = createEnvironmentThreadStateAtoms(connectionAtomRuntime);

const issues = createIssueEnvironmentAtoms(connectionAtomRuntime);

const threadCommands = createThreadEnvironmentAtoms(
  connectionAtomRuntime,
  environmentSnapshot,
  environmentShell.commandHistoryAtom,
);

const quiet = { reportFailure: false } as const;

/** The failure text, or null when the engine accepts the command. */
const failureText = (result: Awaited<ReturnType<typeof runAtomCommand>>) =>
  result._tag === "Success" ? null : commandError(result).message;

export const stopTurn = async (
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  threadId: ThreadId,
) =>
  failureText(
    await runAtomCommand(registry, interruptTurn, { environmentId, input: { threadId } }, quiet),
  );

export const sendTurn = async (
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  thread: Parameters<typeof userTurn>[0],
  text: string,
  options?: Parameters<typeof userTurn>[3],
) => {
  const input = userTurn(thread, MessageId.make(ExpoCrypto.randomUUID()), text, options);
  return failureText(await runAtomCommand(registry, startTurn, { environmentId, input }, quiet));
};

export const cancelQueuedTurn = async (
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  threadId: ThreadId,
  runId: RunId,
) =>
  failureText(
    await runAtomCommand(
      registry,
      cancelQueued,
      { environmentId, input: { threadId, runId } },
      quiet,
    ),
  );

export const editQueuedTurn = async (
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  threadId: ThreadId,
  runId: RunId,
  text: string,
) =>
  failureText(
    await runAtomCommand(
      registry,
      editQueued,
      { environmentId, input: { threadId, runId, text } },
      quiet,
    ),
  );

export const steerQueuedTurn = async (
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  threadId: ThreadId,
  queuedRunId: RunId,
  targetRunId: RunId,
) =>
  failureText(
    await runAtomCommand(
      registry,
      steerQueued,
      { environmentId, input: { threadId, queuedRunId, targetRunId } },
      quiet,
    ),
  );

/** The commands that answer or cancel an agent's question. */
export const questionCommands: QuestionCommands = {
  respond: threadCommands.respondToUserInput,
  dismiss: threadCommands.dismissUserInput,
  interrupt: interruptTurn,
};

/** Pages older turns into a thread that the engine sent bounded. */
export const loadEarlier = (
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  threadId: ThreadId,
) =>
  runAtomCommand(
    registry,
    threadCommands.loadEarlierHistory,
    { environmentId, input: { threadId } },
    quiet,
  );

export function forYouEngine(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  orchestratorThreadId: string | null,
): ForYouEngine {
  return {
    message: async (text) => {
      if (orchestratorThreadId === null) return "Start this board's orchestrator before answering.";
      // The shell row carries the orchestrator's modes, so the phone need not stream its thread.
      const thread = registry
        .get(environmentSnapshot(environmentId))
        ?.threads.find((row) => row.id === orchestratorThreadId);
      if (thread === undefined)
        return "The orchestrator has not loaded yet. Try again in a moment.";
      return sendTurn(registry, environmentId, thread, await text());
    },
    respondApproval: async (request, decision) => {
      const result = await runAtomCommand(
        registry,
        respondApproval,
        {
          environmentId,
          input: {
            threadId: ThreadId.make(request.threadId),
            requestId: RuntimeRequestId.make(request.id),
            decision,
          },
        },
        quiet,
      );
      return failureText(result);
    },
    trackerCall: async (call) => {
      switch (call.operation) {
        case "create": {
          const result = await runAtomCommand(
            registry,
            issues.create,
            { environmentId, input: call.input },
            quiet,
          );
          if (result._tag !== "Success") throw commandError(result);
          return `Created ${result.value.displayKey}: ${result.value.url}`;
        }
        case "setState": {
          const result = await runAtomCommand(
            registry,
            issues.setState,
            { environmentId, input: call.input },
            quiet,
          );
          if (result._tag !== "Success") throw commandError(result);
          return `Moved ${call.input.key} to "${call.input.state}"`;
        }
        case "comment": {
          const result = await runAtomCommand(
            registry,
            issues.comment,
            { environmentId, input: call.input },
            quiet,
          );
          if (result._tag !== "Success") throw commandError(result);
          return `Commented on ${call.input.key}`;
        }
      }
    },
  };
}
