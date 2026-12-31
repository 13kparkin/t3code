import { useAtomValue } from "@effect/atom-react";
import {
  cancelQueuedRun,
  dismissThreadUserInput,
  editQueuedRun,
  interruptThreadTurn,
  promoteQueuedRun,
  respondToThreadUserInput,
  setThreadRuntimeMode,
  startThreadTurn,
  type StartThreadTurnInput,
} from "@t3tools/client-runtime/operations";
import { createOrchestrationEnvironmentAtoms } from "@t3tools/client-runtime/state/orchestration";
import { createEnvironmentCommand } from "@t3tools/client-runtime/state/runtime";
import {
  createEnvironmentThreadStateAtoms,
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
} from "@t3tools/client-runtime/state/threads";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { useCallback } from "react";

import { connectionAtomRuntime } from "../connection/runtime";

// `message.dispatch` carries no runtime mode, so a provider switch that changes it sets it first,
// and on a failure puts the old mode back.
type StartTurnInput = StartThreadTurnInput & { readonly previousRuntimeMode?: RuntimeMode | null };
type StartTurn = ReturnType<typeof startThreadTurn>;

class ModeRestoreError extends Schema.TaggedError<ModeRestoreError>()("ModeRestoreError", {
  runtimeMode: RuntimeMode,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `The turn did not start, and the thread was left in ${this.runtimeMode} mode.`;
  }
}

interface TurnOperations {
  readonly setThreadRuntimeMode: typeof setThreadRuntimeMode;
  readonly startThreadTurn: typeof startThreadTurn;
}

export const makeStartTurn = ({
  setThreadRuntimeMode,
  startThreadTurn,
}: TurnOperations): ((
  input: StartTurnInput,
) => Effect.Effect<
  Effect.Success<StartTurn>,
  Effect.Error<StartTurn> | ModeRestoreError,
  Effect.Services<StartTurn>
>) =>
  Effect.fn("board.startTurn")(function* (input: StartTurnInput) {
    const { threadId, runtimeMode, previousRuntimeMode } = input;
    if (previousRuntimeMode === undefined || previousRuntimeMode === null) {
      return yield* startThreadTurn(input);
    }
    // The board only switches to full access, so the old mode is stricter. It goes back even though
    // the failed call may have changed the mode or started the turn.
    return yield* setThreadRuntimeMode({ threadId, runtimeMode }).pipe(
      Effect.andThen(startThreadTurn(input)),
      Effect.tapError(() =>
        setThreadRuntimeMode({ threadId, runtimeMode: previousRuntimeMode }).pipe(
          Effect.mapError((cause) => new ModeRestoreError({ runtimeMode, cause })),
        ),
      ),
    );
  });

export const runStartTurn = makeStartTurn({ setThreadRuntimeMode, startThreadTurn });

export const startTurn = createEnvironmentCommand(connectionAtomRuntime, {
  label: "board:thread:start-turn",
  execute: runStartTurn,
});

export const interruptTurn = createEnvironmentCommand(connectionAtomRuntime, {
  label: "board:thread:interrupt-turn",
  execute: interruptThreadTurn,
});

export const respondUserInput = createEnvironmentCommand(connectionAtomRuntime, {
  label: "board:thread:respond-user-input",
  execute: respondToThreadUserInput,
});

export const dismissUserInput = createEnvironmentCommand(connectionAtomRuntime, {
  label: "board:thread:dismiss-user-input",
  execute: dismissThreadUserInput,
});

export const cancelQueued = createEnvironmentCommand(connectionAtomRuntime, {
  label: "board:thread:cancel-queued-run",
  execute: cancelQueuedRun,
});

export const editQueued = createEnvironmentCommand(connectionAtomRuntime, {
  label: "board:thread:edit-queued-run",
  execute: editQueuedRun,
});

export const steerQueued = createEnvironmentCommand(connectionAtomRuntime, {
  label: "board:thread:promote-queued-run",
  execute: promoteQueuedRun,
});

/** A thread's live state, which the engine streams while the thread is mounted. */
export const environmentThreads = createEnvironmentThreadStateAtoms(connectionAtomRuntime);

const orchestration = createOrchestrationEnvironmentAtoms(connectionAtomRuntime);

/** One turn item as the engine holds it, with the command output and the diff that the thread's own copy leaves out. */
export const turnItemAtom = orchestration.turnItem;

/** T3's Force stop, which ends the thread's provider session. A later message starts a new one. */
export const forceStopThread = orchestration.forceStopThread;

const NO_THREAD = Atom.make(AsyncResult.success(EMPTY_ENVIRONMENT_THREAD_STATE)).pipe(
  Atom.withLabel("board-thread:none"),
);

type ThreadProjection = Option.Option.Value<EnvironmentThreadState["data"]>;

/**
 * One fact read from a thread's live state, or null before it loads. The caller renders again only
 * when the fact changes, not on every streamed token. `read` must keep its identity.
 */
export function useThreadFact<T>(
  environmentId: EnvironmentId,
  threadId: string | null,
  read: (projection: ThreadProjection) => T,
): T | null {
  return useAtomValue(
    threadId === null
      ? NO_THREAD
      : environmentThreads.stateAtom(environmentId, ThreadId.make(threadId)),
    useCallback(
      (result: AsyncResult.AsyncResult<EnvironmentThreadState, unknown>) =>
        Option.getOrNull(
          Option.map(
            AsyncResult.getOrElse(result, () => EMPTY_ENVIRONMENT_THREAD_STATE).data,
            read,
          ),
        ),
      [read],
    ),
  );
}

/** The thread's live state, or an empty one for a board whose orchestrator has not started. */
export function useEnvironmentThread(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): EnvironmentThreadState {
  const result = useAtomValue(
    threadId === null ? NO_THREAD : environmentThreads.stateAtom(environmentId, threadId),
  );
  return AsyncResult.getOrElse(result, () => EMPTY_ENVIRONMENT_THREAD_STATE);
}
