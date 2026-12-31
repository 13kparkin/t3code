import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { isPendingUserInputOptionSelected } from "@t3tools/client-runtime/state/pending-user-input";
import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { type KeyboardEvent, memo, useContext, useId, useState } from "react";

import { dismissUserInput, interruptTurn, respondUserInput } from "../state/threads";
import {
  chooseOption,
  createPendingQuestions,
  dismissQuestion,
  draftAnswers,
  EMPTY_FORM,
  type QuestionCommands,
  questionFormsAtom,
  questionKey,
  readyAnswers,
  stopQuestionThread,
  submitQuestion,
  typeAnswer,
} from "./pendingQuestion";

const COMMANDS: QuestionCommands = {
  respond: respondUserInput,
  dismiss: dismissUserInput,
  interrupt: interruptTurn,
};

const BUTTON = "rounded-lg border border-line px-3 py-1 hover:bg-hover disabled:opacity-40";

/** The questions a thread waits on, with the controls that answer or cancel them. */
export function PendingQuestions({
  environmentId,
  threadId,
  projection,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  projection: OrchestrationV2ThreadProjection | null;
}) {
  const [pendingOf] = useState(createPendingQuestions);
  return pendingOf(projection).map((request) => (
    <QuestionCard
      key={request.requestId}
      environmentId={environmentId}
      threadId={threadId}
      request={request}
    />
  ));
}

const QuestionCard = memo(function QuestionCard({
  environmentId,
  threadId,
  request,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  request: ThreadPendingUserInput;
}) {
  const registry = useContext(RegistryContext);
  const group = useId();
  const at = { registry, environmentId, threadId };
  const key = questionKey(at, request);
  const form = useAtomValue(questionFormsAtom, (forms) => forms[key] ?? EMPTY_FORM);
  const answers = draftAnswers(request, form);
  const resumable = request.responseCapability !== "not_resumable";
  const locked = form.sending || !resumable;

  const submit = () => void submitQuestion(COMMANDS, at, request);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    if (event.target instanceof HTMLButtonElement) return;
    // The card sits in the composer's form, which Enter would otherwise send.
    event.preventDefault();
    submit();
  };

  return (
    <div
      role="group"
      aria-label="Question from the agent"
      data-testid="pending-question"
      onKeyDown={onKeyDown}
      className="flex max-h-80 flex-col gap-2 overflow-y-auto rounded-xl border border-amber-500/40 bg-panel p-3 text-fg shadow-panel"
    >
      {request.questions.map((question) => {
        const draft = answers[question.id];
        return (
          <fieldset key={question.id} disabled={locked} className="flex min-w-0 flex-col gap-1">
            <legend className="break-words">
              <span className="mr-1.5 text-[11px] text-amber-300">{question.header}</span>
              <span className="whitespace-pre-wrap">{question.question}</span>
            </legend>
            {question.options.map((option) => {
              const value = option.value ?? option.label;
              return (
                <label key={value} className="flex items-start gap-2 rounded px-1 hover:bg-hover">
                  <input
                    type={question.multiSelect ? "checkbox" : "radio"}
                    name={`${group}${question.id}`}
                    checked={isPendingUserInputOptionSelected(question, draft, value)}
                    onChange={() => chooseOption(at, request, question, value)}
                    className="mt-1"
                  />
                  <span className="min-w-0 break-words">
                    {option.label}
                    {option.description !== option.label && (
                      <span className="block text-[11px] text-muted">{option.description}</span>
                    )}
                  </span>
                </label>
              );
            })}
            {question.allowCustomAnswer !== false && (
              <textarea
                rows={1}
                value={draft?.customAnswer ?? ""}
                onChange={(event) => typeAnswer(at, request, question, event.target.value)}
                placeholder={question.options.length === 0 ? "Your answer" : "Other"}
                aria-label={`${question.header}: your own answer`}
                className="field-sizing-content max-h-32 resize-none rounded-lg border border-line bg-bg px-2 py-1 outline-none focus:border-muted"
              />
            )}
          </fieldset>
        );
      })}
      {!resumable && (
        <p className="text-amber-300">
          This question can no longer be answered because its session is gone. Stop the turn to
          clear it.
        </p>
      )}
      {form.error !== null && (
        <p role="alert" className="break-words text-red-400">
          {form.error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {request.dismissible && (
          <button
            type="button"
            disabled={form.sending}
            onClick={() => void dismissQuestion(COMMANDS, at, request)}
            className={BUTTON}
          >
            Dismiss
          </button>
        )}
        {resumable ? (
          <button
            type="button"
            disabled={form.sending || readyAnswers(request, form) === null}
            onClick={submit}
            className={BUTTON}
          >
            {form.sending ? "Sending" : "Submit"}
          </button>
        ) : (
          <button
            type="button"
            disabled={form.sending}
            onClick={() => void stopQuestionThread(COMMANDS, at, request)}
            className={BUTTON}
          >
            Stop
          </button>
        )}
      </div>
    </div>
  );
});
