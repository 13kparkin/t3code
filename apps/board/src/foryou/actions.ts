import { respondToThreadApproval } from "@t3tools/client-runtime/operations";
import {
  secretRequestAnswerInput,
  secretRequestFailureMessage,
  type SecretRequestItem,
  type SecretRequestReply,
} from "@t3tools/client-runtime/secret-request";
import {
  createEnvironmentCommand,
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { EMPTY_ENVIRONMENT_THREAD_STATE } from "@t3tools/client-runtime/state/threads";
import {
  type ChatAttachment,
  CommandId,
  type EnvironmentId,
  MessageId,
  type OrchestrationV2ThreadProjection,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, type AtomRegistry } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import {
  type EngineRequest,
  type ForYouAnswer,
  type ForYouCard,
  forYouMessage,
} from "../domain/forYou";
import type { ReviewTemplateSaveInput } from "../domain/reviewTemplate";
import { trackerCall } from "../issues/issueLinks";
import { failureText } from "../settings/failureText";
import { newId } from "../state/boards";
import { forYouSentAtom } from "./forYouAtoms";
import { runTrackerCall } from "../issues/issueAtoms";
import { applyApprovedSettingChange } from "../state/routing";
import { serverEnvironment } from "../state/server";
import { environmentThreads, startTurn } from "../state/threads";

const respondApproval = createEnvironmentCommand(connectionAtomRuntime, {
  label: "board:foryou:respond-approval",
  execute: respondToThreadApproval,
});

export interface ForYouTarget {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly environmentId: EnvironmentId;
  readonly boardId: string;
  /** The project the board is in, which tracker writes are made through. */
  readonly projectId: string;
  /** The board's folder under `.agentboard`, used when applying approved `setting_change` items. */
  readonly folder?: string;
  readonly onTicketSkill?: (
    next: {
      readonly name: string;
      readonly projectSkill: boolean;
    } | null,
  ) => Promise<string | null>;
  readonly onReviewTemplateSave?: (
    input: ReviewTemplateSaveInput,
    knownSkills: ReadonlyArray<string>,
  ) => Promise<string | null>;
  readonly onReviewTemplateDelete?: (name: string) => Promise<string | null>;
}

type FileCard = Extract<ForYouCard, { readonly origin: "file" }>;
type EngineCard = Extract<ForYouCard, { readonly origin: "engine" }>;

const CHOICE_LABEL = {
  approve: "Approved",
  hold: "Held",
  resume: "Resumed",
  read: "Marked read",
} as const;

const answerLabel = (answer: ForYouAnswer) =>
  answer.type === "choice" ? CHOICE_LABEL[answer.choice] : `Answered: ${answer.text}`;

const setSent = (target: ForYouTarget, card: ForYouCard, choice: string, remove: boolean) => {
  const all = target.registry.get(forYouSentAtom);
  const board = new Map(all[target.boardId]);
  if (remove) board.delete(card.id);
  else {
    board.set(card.id, {
      card,
      choice,
      status: card.origin === "file" ? card.item.status : "open",
    });
  }
  target.registry.set(forYouSentAtom, { ...all, [target.boardId]: board });
};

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

/**
 * Answers a `foryou.jsonl` item by messaging its orchestrator, which records the answer in the file.
 * The card reads as sent from the click, and goes back if the message does not go. Approving a
 * `tracker_write` item makes its change first, and the message carries the outcome. A change that
 * fails leaves the card to retry. Hold changes nothing. Resolves to the failure text, or null once sent.
 */
export async function answerItem(
  target: ForYouTarget,
  orchestratorThreadId: string | null,
  card: FileCard,
  answer: ForYouAnswer,
): Promise<string | null> {
  performance.mark("board:foryou-click", { detail: { id: card.id } });
  const { item } = card;
  let result: string | undefined;
  let failure: string | null;
  try {
    failure = await messageOrchestrator(
      target.registry,
      target.environmentId,
      orchestratorThreadId,
      async () => {
        if (
          item.kind === "tracker_write" &&
          answer.type === "choice" &&
          answer.choice === "approve"
        ) {
          result ??= await runTrackerCall(
            target.registry,
            target.environmentId,
            trackerCall(item.write, target.projectId),
          );
          return forYouMessage(card.id, { ...answer, result });
        }
        if (
          item.kind === "setting_change" &&
          answer.type === "choice" &&
          answer.choice === "approve"
        ) {
          if (target.folder === undefined) {
            throw new Error("Board folder is unavailable for this setting change.");
          }
          const applied = await applyApprovedSettingChange({
            registry: target.registry,
            environmentId: target.environmentId,
            projectId: target.projectId,
            folder: target.folder,
            itemId: card.id,
            write: item.write,
            ...(target.onTicketSkill === undefined ? {} : { onTicketSkill: target.onTicketSkill }),
            ...(target.onReviewTemplateSave === undefined
              ? {}
              : { onReviewTemplateSave: target.onReviewTemplateSave }),
            ...(target.onReviewTemplateDelete === undefined
              ? {}
              : { onReviewTemplateDelete: target.onReviewTemplateDelete }),
          });
          result ??= applied.summary;
          const note =
            applied.followUpNote === undefined
              ? applied.summary
              : `${applied.summary}\n${applied.followUpNote}`;
          return forYouMessage(card.id, { ...answer, result: note });
        }
        return forYouMessage(card.id, answer);
      },
      () => setSent(target, card, answerLabel(answer), false),
    );
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  if (failure === null) return null;
  if (result === undefined) {
    setSent(target, card, "", true);
    return failure;
  }
  const what = item.kind === "setting_change" ? "setting change" : "tracker change";
  return `${failure} The ${what} was already made: ${result}`;
}

/** Answers an engine approval directly. The card leaves once the engine drops the request. */
export async function answerApproval(
  target: ForYouTarget,
  card: EngineCard,
  request: EngineRequest,
  decision: "accept" | "decline",
): Promise<string | null> {
  performance.mark("board:foryou-click", { detail: { id: card.id } });
  setSent(target, card, decision === "accept" ? "Approved" : "Declined", false);
  const result = await runAtomCommand(
    target.registry,
    respondApproval,
    {
      environmentId: target.environmentId,
      input: {
        threadId: ThreadId.make(request.threadId),
        requestId: RuntimeRequestId.make(request.id),
        decision,
      },
    },
    { reportFailure: false },
  );
  if (result._tag === "Success") return null;
  setSent(target, card, "", true);
  return failureText(result);
}

/** Answers a secret request directly, with the value never leaving the card's own state. */
export async function answerSecret(
  target: ForYouTarget,
  card: EngineCard,
  item: SecretRequestItem,
  reply: SecretRequestReply,
): Promise<string | null> {
  const input = secretRequestAnswerInput(item, reply);
  if (input === null) return "Enter the secret first.";
  performance.mark("board:foryou-click", { detail: { id: card.id } });
  setSent(target, card, reply.type === "decline" ? "Declined" : "Saved securely", false);
  const result = await runAtomCommand(
    target.registry,
    serverEnvironment.answerSecretRequest,
    { environmentId: target.environmentId, input },
    // The failure cause holds the secret, so it stays out of the console.
    { reportFailure: false, reportDefect: false },
  );
  if (result._tag === "Success") return null;
  setSent(target, card, "", true);
  return isAtomCommandInterrupted(result)
    ? null
    : secretRequestFailureMessage(squashAtomCommandFailure(result));
}
