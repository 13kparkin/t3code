import { EnvironmentId, NodeId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

// The markdown module graph reads the Electron bridge and local storage when it loads.
vi.stubGlobal("window", {});
vi.stubGlobal("localStorage", { getItem: () => null });
vi.mock("../state/artifacts", () => ({
  useMediaFileUrl: (_environmentId: string, threadId: string, path: string) => ({
    _tag: "Success",
    url: `http://127.0.0.1:1/${threadId}${path}`,
  }),
}));
vi.mock("./MessageActions", () => ({ MessageActions: () => null }));
vi.mock("./WorkRow", async () => {
  const { WorkLog: OpenRow } = await import("./WorkLog");
  return { WorkRow: OpenRow };
});
vi.mock("./WorkStep", async () => {
  const { StepBody: OpenStep } = await import("./StepBody");
  return { WorkStep: OpenStep };
});
const { ChatMarkdown } = await import("./Markdown");
const { timelineSource } = await import("./projectionSource");
const { timelineRows } = await import("./timeline");
const { TimelineRowView } = await import("./TimelineRowView");

const html = (text: string, trust: "other" | "file") =>
  renderToStaticMarkup(createElement(ChatMarkdown, { text, trust }));

describe("markdown from an agent", () => {
  const reply = createElement(ChatMarkdown, { text: "![shot](/home/u/shot.png)" });

  it("Given an image at a path on the engine's host, when a reply renders, then the page does not load that path", () => {
    const out = renderToStaticMarkup(reply);
    expect(out).not.toContain('src="/home/u/shot.png"');
    expect(out).toContain("shot");
  });

  it("Given a thread's reply row, when it holds a host image, then the image loads by the engine's URL", () => {
    const out = renderToStaticMarkup(
      createElement(TimelineRowView, {
        row: {
          kind: "assistant",
          id: "m1",
          text: "![shot](/home/u/shot.png)",
          streaming: false,
          at: null,
          turnStartedAt: null,
        },
        brief: false,
        environmentId: EnvironmentId.make("env"),
        threadId: ThreadId.make("t1"),
      }),
    );
    expect(out).toContain('src="http://127.0.0.1:1/t1/home/u/shot.png"');
  });

  it("Given a delegated task that returned an image, when its step is open, then the image loads by the engine's URL", () => {
    const item = {
      id: TurnItemId.make("item"),
      threadId: ThreadId.make("t1"),
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: "completed",
      title: null,
      startedAt: null,
      completedAt: null,
      updatedAt: DateTime.makeUnsafe("2026-12-07T00:00:00Z"),
      type: "subagent",
      subagentId: NodeId.make("node"),
      origin: "app_owned",
      driver: ProviderDriverKind.make("claudeAgent"),
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      childThreadId: null,
      prompt: "Smoke the change",
      result: "**Passed.**\n\n![shot](/home/u/shot.png)",
    } satisfies OrchestrationV2TurnItem;
    const [row] = timelineRows(
      timelineSource({
        runs: [],
        messages: [],
        runtimeRequests: [],
        visibleTurnItems: [
          {
            position: 1,
            visibility: "local",
            sourceThreadId: item.threadId,
            sourceItemId: item.id,
            item,
          },
        ],
      }),
    );
    const out = renderToStaticMarkup(
      createElement(TimelineRowView, {
        row: row!,
        brief: false,
        environmentId: EnvironmentId.make("env"),
        threadId: item.threadId,
      }),
    );
    expect(out).toContain('src="http://127.0.0.1:1/t1/home/u/shot.png"');
    expect(out).toContain('aria-label="Enlarge shot"');
    expect(out).toContain("<strong>Passed.</strong>");
  });

  it("Given a direct image in a reply, when rendered, then it wraps the image in an enlarge trigger button", () => {
    const out = renderToStaticMarkup(
      createElement(ChatMarkdown, { text: "![diagram](https://example.com/a.png)" }),
    );
    expect(out).toContain('aria-label="Enlarge diagram"');
    expect(out).toContain('src="https://example.com/a.png"');
  });
});

describe("markdown from other people", () => {
  it("Given an image from a loopback address, when untrusted text renders, then no image is drawn and its alt text stays", () => {
    const out = html("![probe](http://127.0.0.1:3813/api/x.png)", "other");
    expect(out).not.toContain("<img");
    expect(out).toContain("probe");
  });

  it("Given a picture whose source is loopback and an image from a public host, when untrusted text renders, then no loopback address is in the output", () => {
    const out = html(
      '<picture><x><source srcset="http://127.0.0.1:3813/api/x.png"></x><img src="https://example.com/a.png"></picture>',
      "other",
    );
    expect(out).not.toContain("127.0.0.1");
  });
});

describe("markdown from a board file", () => {
  it.each([
    ["<script>alert(1)</script>", "<script"],
    ['<img src=x onerror="alert(1)">', "<img"],
    ['<iframe src="https://example.com"></iframe>', "<iframe"],
    ["<details><summary>More</summary>Hidden</details>", "<details"],
    ['<a href="javascript:alert(1)">go</a>', "<a "],
  ])(
    "Given the raw HTML %s, when a file note renders, then no element is made and its tag shows as text",
    (source, tag) => {
      const out = html(`Before ${source} after`, "file");
      expect([out.includes(tag), out.includes(tag.replace("<", "&lt;"))]).toEqual([false, true]);
    },
  );

  it("Given a markdown image, when a file note renders, then no image is drawn and its alt text stays", () => {
    const out = html("![chart](artifacts/chart.png)", "file");
    expect([out.includes("<img"), out.includes("chart")]).toEqual([false, true]);
  });

  it("Given a web link, when a file note renders, then it opens in a new window with no opener and not in the browser panel", () => {
    const out = html("[site](https://example.com)", "file");
    // Only the chat link, whose click opens the browser panel, marks its kind.
    expect([
      out.includes('target="_blank" rel="noopener noreferrer"'),
      out.includes("data-link-kind"),
    ]).toEqual([true, false]);
  });

  it("Given a comment with text after it, when a file note renders, then the comment is gone and the text stays", () => {
    const out = html("<!-- hidden --> Keep this.", "file");
    expect([out.includes("hidden"), out.includes("Keep this.")]).toEqual([false, true]);
  });

  it("Given a javascript link in markdown, when a file note renders, then it has no href", () => {
    expect(html("[go](javascript:alert(1))", "file")).not.toContain("javascript:");
  });
});

describe("escaped brackets in thread link labels", () => {
  it("renders escaped brackets in t3-thread and hosted thread links inline with no display math", () => {
    const out = renderToStaticMarkup(
      createElement(ChatMarkdown, {
        text: "See [\\[PR-20\\] sonic](t3-thread://v2/env-1/t-1) and [\\[T-252\\] settings](https://app.t3.codes/threads/env-1/t-2).",
      }),
    );
    expect(out).toContain(">[PR-20] sonic</a>");
    expect(out).toContain(">[T-252] settings</a>");
    expect(out).not.toContain("data-markdown-math");
    expect(out).not.toContain("katex-display");
  });

  it("keeps genuine LaTeX display and inline math working beside a bracketed thread link", () => {
    const out = renderToStaticMarkup(
      createElement(ChatMarkdown, {
        text: "See [\\[PR-20\\] sonic](t3-thread://v2/env-1/t-1), then \\[x + y\\] and $a + b$.",
      }),
    );
    expect(out).toContain(">[PR-20] sonic</a>");
    expect(out).toContain('data-markdown-math="display"');
    expect(out).toContain('data-markdown-math="inline"');
  });

  it("leaves non-thread links and code spans untouched", () => {
    const out = renderToStaticMarkup(
      createElement(ChatMarkdown, {
        text: "Code `[\\[PR-20\\] sonic](t3-thread://v2/env-1/t-1)` and [\\[PR-20\\]](https://example.com).",
      }),
    );
    expect(out).toContain(">[\\[PR-20\\] sonic](t3-thread://v2/env-1/t-1)</code>");
    expect(out).toContain('data-markdown-math="display"');
  });
});
