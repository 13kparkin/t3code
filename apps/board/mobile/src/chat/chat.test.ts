import {
  createPendingQuestions,
  type QuestionCommands,
  stopQuestionThread,
  submitQuestion,
  typeAnswer,
} from "@agent-board/app/chat/pendingQuestion";
import { pendingQuestionProjection } from "@agent-board/app/chat/pendingQuestion.fixtures";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  chatStream,
  parseMarkdown,
  shouldRetryHistory,
  sourceOf,
  tableColumnWidths,
  threadLive,
  userTurn,
} from "./chat";
import { resolveChatImageSource } from "./imageSource";

describe("userTurn", () => {
  it("sends the literal text in the thread's own modes", () => {
    const text = `status?\n${"x".repeat(5_000)}`;
    expect(
      userTurn(
        { id: ThreadId.make("orch"), runtimeMode: "approval-required", interactionMode: "plan" },
        MessageId.make("m1"),
        text,
      ),
    ).toEqual({
      threadId: "orch",
      message: { messageId: "m1", role: "user", text, attachments: [] },
      runtimeMode: "approval-required",
      interactionMode: "plan",
    });
  });

  it("queues a message sent while a turn runs and starts a fresh session after /clear, as desktop does", () => {
    const thread = {
      id: ThreadId.make("orch"),
      runtimeMode: "full-access",
      interactionMode: "default",
    } as const;
    const turn = userTurn(thread, MessageId.make("m2"), "also check the README", {
      live: true,
      fresh: true,
    });
    expect(turn.dispatchMode).toBe("queue");
    expect(turn.freshContext).toBe(true);
    expect(threadLive(null)).toBe(false);
    expect(threadLive({ runs: [{ status: "running" }] })).toBe(true);
  });
});

describe("chatStream", () => {
  function setup() {
    const events: Array<string> = [];
    const stream = Atom.make((get) => {
      events.push("open");
      get.addFinalizer(() => events.push("close"));
      return "thread";
    });
    const registry = AtomRegistry.make();
    return { events, stream, registry };
  }

  it("closes the thread stream when the tab blurs and opens it again on focus", () => {
    // The registry removes an unmounted atom on a scheduled task, as with the engine's idle TTL of 0, so timers run before each remount.
    using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
    vi.useFakeTimers();
    const { events, stream, registry } = setup();
    const focused = registry.mount(chatStream(stream, true, true));
    expect(registry.get(chatStream(stream, true, true))).toBe("thread");
    focused();
    vi.runAllTimers();
    const blurred = registry.mount(chatStream(stream, false, true));
    expect(registry.get(chatStream(stream, false, true))).toBeNull();
    blurred();
    vi.runAllTimers();
    registry.mount(chatStream(stream, true, true));
    expect(events).toEqual(["open", "close", "open"]);
  });

  it("does not open the stream while the app is in the background", () => {
    const { events, stream, registry } = setup();
    registry.mount(chatStream(stream, true, false));
    expect(events).toEqual([]);
  });
});

describe("shouldRetryHistory", () => {
  it.each([
    ["a failed load, dragged at the top", "Request timed out.", 0, true],
    ["a failed load, dragged far below the top", "Request timed out.", 2_000, false],
    ["no failure, dragged at the top", null, 0, false],
  ] as const)("%s", (_case, error, top, retry) => {
    expect(shouldRetryHistory({ error }, top, 800)).toBe(retry);
  });
});

describe("parseMarkdown", () => {
  it("reads bold, a list, a link and a fenced block as the desktop does", () => {
    const text =
      "The run **failed**:\n\n- one\n- [docs](https://example.com)\n\n```ts\nconst a = 1;\n```";
    expect(parseMarkdown(text)?.children).toMatchObject([
      { type: "paragraph", children: [{}, { type: "strong" }, {}] },
      {
        type: "list",
        ordered: false,
        children: [
          {},
          { children: [{ children: [{ type: "link", url: "https://example.com" }] }] },
        ],
      },
      { type: "code", lang: "ts", value: "const a = 1;" },
    ]);
  });

  it("draws a fence still streaming as code up to the end", () => {
    expect(parseMarkdown("```ts\nconst a")?.children).toMatchObject([
      { type: "code", lang: "ts", value: "const a" },
    ]);
  });

  it("returns null when nesting runs the parser out of stack, so the reply shows as text", () => {
    expect(parseMarkdown(`${">".repeat(20_000)} x`)).toBeNull();
  });

  it("cuts a deep block drawn as written to a bounded length", () => {
    const text = `deep reply start\n\n${"> ".repeat(2_000)}${"x".repeat(251_000)}`;
    const [, quote] = parseMarkdown(text)?.children ?? [];
    expect(text.length).toBeGreaterThan(255_000);
    expect(quote && sourceOf(quote, text)).toBe(`${text.slice(18, 10_018)}…`);
  });

  it("sizes each table column from its longest cell, within a floor and a ceiling, including cells past the header", () => {
    const text = `| a | b | c |\n| - | - | - |\n| 1 | a longer cell | ${"x".repeat(80)} |\n| 2 | 3 | 4 | a fourth |`;
    const [table] = parseMarkdown(text)?.children ?? [];
    expect(table?.type === "table" && tableColumnWidths(table)).toEqual([64, 146, 220, 96]);
  });

  it("parses markdown images as image nodes inside paragraphs", () => {
    expect(parseMarkdown("Look ![shot](/home/u/shot.png) here")?.children).toMatchObject([
      {
        type: "paragraph",
        children: [
          { type: "text", value: "Look " },
          { type: "image", url: "/home/u/shot.png", alt: "shot" },
          { type: "text", value: " here" },
        ],
      },
    ]);
  });
});

describe("resolveChatImageSource", () => {
  const host = { environmentId: "env-1", threadId: "t-1" };

  it("allows direct https and data URIs only for explicitly trusted chat markdown", () => {
    expect(resolveChatImageSource("https://example.com/a.png", "trusted", null)).toEqual({
      kind: "direct",
      uri: "https://example.com/a.png",
    });
    expect(resolveChatImageSource("https://example.com/a.png", undefined, null)).toEqual({
      kind: "fallback",
    });
  });

  it("resolves host paths via media-file only when trusted and a media host is present", () => {
    expect(resolveChatImageSource("/home/u/shot.png", "trusted", host)).toEqual({
      kind: "host",
      host,
      path: "/home/u/shot.png",
    });
    expect(resolveChatImageSource("/home/u/shot.png", "trusted", null)).toEqual({
      kind: "fallback",
    });
    expect(resolveChatImageSource("/home/u/shot.png", undefined, host)).toEqual({
      kind: "fallback",
    });
  });

  it("blocks all images from untrusted or board-file markdown", () => {
    expect(resolveChatImageSource("/home/u/shot.png", "other", host)).toEqual({ kind: "fallback" });
    expect(resolveChatImageSource("https://example.com/a.png", "other", host)).toEqual({
      kind: "fallback",
    });
    expect(resolveChatImageSource("/home/u/shot.png", "file", host)).toEqual({ kind: "fallback" });
  });
});

describe("a question the engine can no longer take an answer to", () => {
  it("sends no answer from the phone and interrupts the turn instead", async () => {
    const sent: Array<readonly [string, unknown]> = [];
    const command = (label: string) => ({
      label,
      run: (_registry: AtomRegistry.AtomRegistry, value: { readonly input: unknown }) => {
        sent.push([label, value.input]);
        return Effect.void;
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
    const [request] = createPendingQuestions()(pendingQuestionProjection("not_resumable"));
    typeAnswer(at, request!, request!.questions[0]!, "too late");
    typeAnswer(at, request!, request!.questions[1]!, "too late");
    await submitQuestion(commands, at, request!);
    await stopQuestionThread(commands, at, request!);
    expect(sent).toEqual([["interrupt", { threadId: "thread" }]]);
  });
});
