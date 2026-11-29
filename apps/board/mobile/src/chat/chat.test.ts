import { MessageId, ThreadId } from "@t3tools/contracts";
import { Atom, AtomRegistry } from "effect/reactivity";
import type { RootContent } from "mdast";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  chatStream,
  isWebLink,
  parseMarkdown,
  shouldRetryHistory,
  sourceOf,
  userTurn,
} from "./chat";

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
  const withoutPositions = (nodes: ReadonlyArray<RootContent>) =>
    JSON.parse(JSON.stringify(nodes, (key, field) => (key === "position" ? undefined : field)));

  it("reads bold, a list, a link and a fenced block as the desktop does", () => {
    const text =
      "The run **failed**:\n\n- one\n- [docs](https://example.com)\n\n```ts\nconst a = 1;\n```";
    expect(withoutPositions(parseMarkdown(text).children)).toEqual([
      {
        type: "paragraph",
        children: [
          { type: "text", value: "The run " },
          { type: "strong", children: [{ type: "text", value: "failed" }] },
          { type: "text", value: ":" },
        ],
      },
      {
        type: "list",
        ordered: false,
        start: null,
        spread: false,
        children: [
          {
            type: "listItem",
            spread: false,
            checked: null,
            children: [{ type: "paragraph", children: [{ type: "text", value: "one" }] }],
          },
          {
            type: "listItem",
            spread: false,
            checked: null,
            children: [
              {
                type: "paragraph",
                children: [
                  {
                    type: "link",
                    title: null,
                    url: "https://example.com",
                    children: [{ type: "text", value: "docs" }],
                  },
                ],
              },
            ],
          },
        ],
      },
      { type: "code", lang: "ts", meta: null, value: "const a = 1;" },
    ]);
  });

  it("draws a fence still streaming as code up to the end", () => {
    expect(withoutPositions(parseMarkdown("```ts\nconst a").children)).toEqual([
      { type: "code", lang: "ts", meta: null, value: "const a" },
    ]);
  });

  it("keeps a table as its written text", () => {
    const text = "| a | b |\n| - | - |\n| 1 | 2 |";
    const [table] = parseMarkdown(text).children;
    expect(table?.type).toBe("table");
    expect(table && sourceOf(table, text)).toBe(text);
  });
});

describe("isWebLink", () => {
  it.each([
    ["https://github.com/a/b/pull/1", true],
    ["HTTP://example.com", true],
    ["/home/kyle/notes.md", false],
    ["#heading", false],
  ])("%s opens: %s", (url, opens) => {
    expect(isWebLink(url)).toBe(opens);
  });
});
