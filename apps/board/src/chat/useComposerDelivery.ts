import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import type { AtomRegistry } from "effect/reactivity";
import { type Dispatch, type RefObject, type SetStateAction, useRef, useState } from "react";

import type { PickableInstance } from "../providers/providers";
import { failureText } from "../settings/failureText";
import { startTurn } from "../state/threads";
import type { ChatSubject } from "./chatSubject";
import { prepareSend } from "./prepareSend";
import type { PendingSend } from "./timeline";

/** Serializes outgoing sends so a follow-up cannot overtake an upload in flight. */
export function useComposerDelivery(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projection: OrchestrationV2ThreadProjection | null;
  readonly instances: ReadonlyArray<PickableInstance>;
  readonly live: boolean;
  readonly queueLength: number;
  readonly chatKind: ChatSubject["kind"];
  readonly deleted: RefObject<Set<string>>;
  readonly setSends: Dispatch<SetStateAction<ReadonlyArray<PendingSend>>>;
}) {
  const [dispatched, setDispatched] = useState<ReadonlySet<string>>(new Set());
  const outbox = useRef<Promise<void>>(Promise.resolve());

  const settle = (messageId: PendingSend["messageId"], state: PendingSend["state"]) =>
    input.setSends((all) =>
      all.map((send) => (send.messageId === messageId ? { ...send, state } : send)),
    );

  const fail = (messageId: PendingSend["messageId"], error: string) =>
    settle(messageId, { kind: "failed", error });

  const deliver = async (pending: PendingSend) => {
    if (input.deleted.current.has(pending.messageId)) return;
    if (input.projection === null) {
      fail(pending.messageId, "The thread is not loaded yet.");
      return;
    }
    const prepared = await prepareSend(
      input.registry,
      input.environmentId,
      pending,
      input.instances,
      input.projection.thread,
      input.live || input.queueLength > 0,
      input.chatKind,
    );
    if ("error" in prepared) {
      fail(pending.messageId, prepared.error);
      return;
    }
    const { selection, standing, runtimeMode, attachments } = prepared;
    if (input.deleted.current.has(pending.messageId)) return;
    setDispatched((all) => new Set(all).add(pending.messageId));
    const result = await runAtomCommand(
      input.registry,
      startTurn,
      {
        environmentId: input.environmentId,
        input: {
          threadId: input.threadId,
          message: {
            messageId: pending.messageId,
            role: "user",
            text: standing === null ? pending.text : `${standing}\n\n${pending.text}`,
            attachments,
          },
          runtimeMode: runtimeMode ?? input.projection.thread.runtimeMode,
          previousRuntimeMode: runtimeMode === null ? null : input.projection.thread.runtimeMode,
          interactionMode: input.projection.thread.interactionMode,
          ...(selection === null ? {} : { modelSelection: selection }),
          ...(pending.fresh ? { freshContext: true } : {}),
          ...(input.live ? { dispatchMode: "queue" as const } : {}),
        },
      },
      { reportFailure: false },
    );
    if (result._tag !== "Success") fail(pending.messageId, failureText(result));
  };

  const enqueue = (pending: PendingSend) => {
    const run = outbox.current.then(() => deliver(pending));
    outbox.current = run.catch(() => undefined);
  };

  const retry = (pending: PendingSend) => {
    settle(pending.messageId, { kind: "sending" });
    enqueue(pending);
  };

  return { dispatched, enqueue, retry };
}
