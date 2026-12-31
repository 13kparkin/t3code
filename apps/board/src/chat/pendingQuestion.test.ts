import { makeThreadRequestsResolvedAnnouncer } from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import { AtomRegistry } from "effect/reactivity";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import {
  chooseOption,
  createPendingQuestions,
  dismissQuestion,
  EMPTY_FORM,
  type QuestionCommands,
  questionFormsAtom,
  questionKey,
  submitQuestion,
  typeAnswer,
} from "./pendingQuestion";
import { PendingQuestions } from "./PendingQuestions";
import { pendingQuestionProjection } from "./pendingQuestion.fixtures";

function setup(failure: string | null = null) {
  const sent: Array<readonly [string, unknown]> = [];
  const command = (label: string) => ({
    label,
    run: (_registry: AtomRegistry.AtomRegistry, value: { readonly input: unknown }) => {
      sent.push([label, value.input]);
      return failure === null ? Effect.void : Effect.fail(new Error(failure));
    },
  });
  const commands: QuestionCommands = {
    respond: command("respond"),
    dismiss: command("dismiss"),
    interrupt: command("interrupt"),
  };
  const at = {
    registry: AtomRegistry.make(),
    environmentId: EnvironmentId.make("environment"),
    threadId: ThreadId.make("thread"),
  };
  const projection = pendingQuestionProjection();
  const [request] = createPendingQuestions()(projection);
  const form = () => at.registry.get(questionFormsAtom)[questionKey(at, request!)] ?? EMPTY_FORM;
  const [plan, checks] = request!.questions;
  return { sent, commands, at, projection, request: request!, form, plan: plan!, checks: checks! };
}

describe("answering a pending question", () => {
  it("keeps the same list while a reply streams, and changes it when the request closes", () => {
    const { projection } = setup();
    const pendingOf = createPendingQuestions();
    const first = pendingOf(projection);
    expect(pendingOf({ ...projection, turnItems: [...projection.turnItems] })).toBe(first);
    expect(pendingOf({ ...projection, runtimeRequests: [] })).toEqual([]);
  });

  it("sends a choice and a multi-select together once both are answered", async () => {
    const { sent, commands, at, request, plan, checks } = setup();
    chooseOption(at, request, checks, "lint");
    await submitQuestion(commands, at, request);
    expect(sent).toEqual([]);

    chooseOption(at, request, plan, "plan-a");
    chooseOption(at, request, plan, "plan-b");
    chooseOption(at, request, checks, "types");
    await submitQuestion(commands, at, request);
    expect(sent).toEqual([
      [
        "respond",
        {
          threadId: "thread",
          requestId: "ask",
          answers: { plan: "plan-b", checks: ["lint", "types"] },
        },
      ],
    ]);
  });

  it("sends typed text in place of a picked option", async () => {
    const { sent, commands, at, request, plan, checks } = setup();
    chooseOption(at, request, plan, "plan-a");
    typeAnswer(at, request, plan, "  neither  ");
    typeAnswer(at, request, checks, "smoke");
    await submitQuestion(commands, at, request);
    expect(sent[0]?.[1]).toMatchObject({ answers: { plan: "neither", checks: "smoke" } });
  });

  it("keeps the draft and shows the error when sending fails", async () => {
    const { commands, at, request, plan, checks, form } = setup("The engine refused it.");
    typeAnswer(at, request, plan, "neither");
    chooseOption(at, request, checks, "lint");
    await submitQuestion(commands, at, request);
    expect(form()).toMatchObject({
      sending: false,
      error: "The engine refused it.",
      answers: { plan: { customAnswer: "neither" }, checks: { selectedOptionValues: ["lint"] } },
    });
  });

  it("dismisses the request", async () => {
    const { sent, commands, at, request } = setup();
    await dismissQuestion(commands, at, request);
    expect(sent).toEqual([["dismiss", { threadId: "thread", requestId: "ask" }]]);
  });

  it("drops the draft once the request is no longer pending", () => {
    const { at, projection, request, plan, form } = setup();
    const announce = makeThreadRequestsResolvedAnnouncer(at.environmentId, at.threadId);
    chooseOption(at, request, plan, "plan-a");
    announce(projection.runtimeRequests);
    expect(form().answers).not.toEqual({});

    announce([]);
    expect(at.registry.get(questionFormsAtom)).toEqual({});
  });

  it("shows one queued question at a time, with its place in the queue", () => {
    const first = pendingQuestionProjection("message", "ask");
    const second = pendingQuestionProjection("message", "ask-2");
    const html = renderToStaticMarkup(
      createElement(PendingQuestions, {
        environmentId: EnvironmentId.make("environment"),
        threadId: ThreadId.make("thread"),
        projection: {
          ...first,
          runtimeRequests: [...first.runtimeRequests, ...second.runtimeRequests],
          turnItems: [...first.turnItems, ...second.turnItems],
        } as unknown as OrchestrationV2ThreadProjection, // the card reads only these fields
      }),
    );
    expect(html.match(/data-testid="pending-question"/g)).toHaveLength(1);
    expect(html).toContain("1 of 2");
  });
});
