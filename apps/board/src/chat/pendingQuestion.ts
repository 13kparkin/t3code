import type {
  DismissThreadUserInputInput,
  InterruptThreadTurnInput,
  RespondToThreadUserInputInput,
} from "@t3tools/client-runtime/operations";
import {
  buildPendingUserInputAnswers,
  type PendingUserInputDraftAnswer,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
} from "@t3tools/client-runtime/state/pending-user-input";
import { type AtomCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  derivePendingThreadRequests,
  onThreadRequestsResolved,
  pruneResolvedUserInputDrafts,
  seedUserInputDraftAnswers,
  type ThreadPendingUserInput,
  type ThreadUserInputQuestion,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { failureText } from "../settings/failureText";

const NO_QUESTIONS: ReadonlyArray<ThreadPendingUserInput> = [];

/** A thread's unanswered questions, the same array until one of them changes, so streamed tokens render no card. */
export function createPendingQuestions() {
  let last = NO_QUESTIONS;
  return (projection: Parameters<typeof derivePendingThreadRequests>[0] | null) => {
    const next = projection === null ? [] : derivePendingThreadRequests(projection).userInputs;
    if (!Equal.equals(last, next)) last = next.length === 0 ? NO_QUESTIONS : next;
    return last;
  };
}

export interface QuestionForm {
  readonly answers: Record<string, PendingUserInputDraftAnswer>;
  readonly sending: boolean;
  readonly error: string | null;
}

export const EMPTY_FORM: QuestionForm = { answers: {}, sending: false, error: null };

const NO_FORMS: Record<string, QuestionForm> = {};

/** What is typed and picked per request, kept outside the card so a remount or a panel move loses nothing. */
export const questionFormsAtom = Atom.writable(
  (get) => {
    get.addFinalizer(
      onThreadRequestsResolved(({ environmentId, threadId, pendingRequestIds }) => {
        const forms = Option.getOrElse(get.self<Record<string, QuestionForm>>(), () => ({}));
        get.setSelf(
          pruneResolvedUserInputDrafts(forms, environmentId, threadId, pendingRequestIds),
        );
      }),
    );
    return NO_FORMS;
  },
  (context, forms: Record<string, QuestionForm>) => context.setSelf(forms),
).pipe(Atom.keepAlive, Atom.withLabel("board-question-forms"));

/** Where a question is answered. */
export interface QuestionThread {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

export const questionKey = (at: QuestionThread, request: ThreadPendingUserInput) =>
  userInputDraftKey(at.environmentId, at.threadId, request.requestId);

/** The typed and picked answers, with the provider's prefilled ones under any the user has not touched. */
export const draftAnswers = (request: ThreadPendingUserInput, form: QuestionForm) =>
  seedUserInputDraftAnswers(request.questions, form.answers);

function change(at: QuestionThread, key: string, next: (form: QuestionForm) => QuestionForm) {
  at.registry.update(questionFormsAtom, (forms) => ({
    ...forms,
    [key]: next(forms[key] ?? EMPTY_FORM),
  }));
}

function editAnswer(
  at: QuestionThread,
  request: ThreadPendingUserInput,
  question: ThreadUserInputQuestion,
  edit: (draft: PendingUserInputDraftAnswer | undefined) => PendingUserInputDraftAnswer,
) {
  change(at, questionKey(at, request), (form) => ({
    ...form,
    answers: { ...form.answers, [question.id]: edit(draftAnswers(request, form)[question.id]) },
  }));
}

export const chooseOption = (
  at: QuestionThread,
  request: ThreadPendingUserInput,
  question: ThreadUserInputQuestion,
  value: string,
) =>
  editAnswer(at, request, question, (draft) =>
    togglePendingUserInputOptionSelection(question, draft, value),
  );

export const typeAnswer = (
  at: QuestionThread,
  request: ThreadPendingUserInput,
  question: ThreadUserInputQuestion,
  text: string,
) =>
  editAnswer(at, request, question, (draft) =>
    setPendingUserInputCustomAnswer(question, draft, text),
  );

/** The commands a client answers with. */
export interface QuestionCommands {
  readonly respond: AtomCommand<
    { environmentId: EnvironmentId; input: RespondToThreadUserInputInput },
    unknown,
    unknown
  >;
  readonly dismiss: AtomCommand<
    { environmentId: EnvironmentId; input: DismissThreadUserInputInput },
    unknown,
    unknown
  >;
  readonly interrupt: AtomCommand<
    { environmentId: EnvironmentId; input: InterruptThreadTurnInput },
    unknown,
    unknown
  >;
}

async function send<W>(
  at: QuestionThread,
  request: ThreadPendingUserInput,
  command: AtomCommand<W, unknown, unknown>,
  input: W,
) {
  const key = questionKey(at, request);
  if (at.registry.get(questionFormsAtom)[key]?.sending) return;
  change(at, key, (form) => ({ ...form, sending: true, error: null }));
  const result = await runAtomCommand(at.registry, command, input, { reportFailure: false });
  const error = result._tag === "Success" ? null : failureText(result);
  // A resolved request's form is already pruned and stays gone.
  if (at.registry.get(questionFormsAtom)[key] === undefined) return;
  change(at, key, (form) => ({ ...form, sending: false, error }));
}

/** The answers to send, or null while the request cannot be answered or a question still needs one. */
export const readyAnswers = (request: ThreadPendingUserInput, form: QuestionForm) =>
  request.responseCapability === "not_resumable"
    ? null
    : buildPendingUserInputAnswers(request.questions, draftAnswers(request, form));

export async function submitQuestion(
  commands: QuestionCommands,
  at: QuestionThread,
  request: ThreadPendingUserInput,
) {
  const form = at.registry.get(questionFormsAtom)[questionKey(at, request)] ?? EMPTY_FORM;
  const answers = readyAnswers(request, form);
  if (answers === null) return;
  await send(at, request, commands.respond, {
    environmentId: at.environmentId,
    input: { threadId: at.threadId, requestId: request.requestId, answers },
  });
}

export const dismissQuestion = (
  commands: QuestionCommands,
  at: QuestionThread,
  request: ThreadPendingUserInput,
) =>
  send(at, request, commands.dismiss, {
    environmentId: at.environmentId,
    input: { threadId: at.threadId, requestId: request.requestId },
  });

/** The way out of a question the engine can no longer take an answer to. */
export const stopQuestionThread = (
  commands: QuestionCommands,
  at: QuestionThread,
  request: ThreadPendingUserInput,
) =>
  send(at, request, commands.interrupt, {
    environmentId: at.environmentId,
    input: { threadId: at.threadId },
  });
