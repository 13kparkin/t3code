import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { EMPTY_ENVIRONMENT_THREAD_STATE } from "@t3tools/client-runtime/state/threads";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import { CommandId, type EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import * as Option from "effect/Option";
import { AsyncResult, type AtomRegistry } from "effect/reactivity";

import { failureText } from "../settings/failureText";
import { newId } from "./boards";
import { environmentThreads, startTurn } from "./threads";

// A thread's state streams only while something subscribes to it, which a board's card does only
// while it is on screen. A send to any other board holds its own subscription until it loads.
const THREAD_LOAD_MS = 15_000;

function loadThread(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  threadId: ThreadId,
) {
  let release = () => {};
  const projection = new Promise<OrchestrationV2ThreadProjection | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), THREAD_LOAD_MS);
    release = registry.subscribe(
      environmentThreads.stateAtom(environmentId, threadId),
      (state) => {
        const loaded = Option.getOrNull(
          AsyncResult.getOrElse(state, () => EMPTY_ENVIRONMENT_THREAD_STATE).data,
        );
        if (loaded === null) return;
        clearTimeout(timer);
        resolve(loaded);
      },
      { immediate: true },
    );
  });
  return { projection, release: () => release() };
}

/**
 * Sends `text` to an orchestrator as the user, with the orchestrator's own runtime mode. Resolves
 * to the failure text, or null once sent. `beforeSend` runs before the thread loads, so a card
 * marked sent there cannot be answered twice during the wait; its caller undoes it on failure.
 */
export async function messageOrchestrator(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  orchestratorThreadId: string | null,
  text: () => Promise<string>,
  beforeSend: () => void = () => undefined,
  attachments: ReadonlyArray<ChatAttachment> = [],
  /** A fixed id makes a resend a no-op, because the engine replays a command id it already ran. */
  commandId?: string,
): Promise<string | null> {
  if (orchestratorThreadId === null) return "Start this board's orchestrator before answering.";
  const threadId = ThreadId.make(orchestratorThreadId);
  const thread = loadThread(registry, environmentId, threadId);
  beforeSend();
  try {
    const projection = await thread.projection;
    if (projection === null) return "The orchestrator has not loaded yet. Try again in a moment.";
    const result = await runAtomCommand(
      registry,
      startTurn,
      {
        environmentId,
        input: {
          ...(commandId === undefined ? {} : { commandId: CommandId.make(commandId) }),
          threadId,
          message: {
            messageId: MessageId.make(newId()),
            role: "user",
            text: await text(),
            attachments,
          },
          runtimeMode: projection.thread.runtimeMode,
          interactionMode: projection.thread.interactionMode,
        },
      },
      { reportFailure: false },
    );
    return result._tag === "Success" ? null : failureText(result);
  } finally {
    thread.release();
  }
}
