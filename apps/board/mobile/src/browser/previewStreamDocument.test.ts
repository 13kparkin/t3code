import { normalizeUrl } from "@agent-board/app/browser/tabs";
import { describe, expect, it } from "vite-plus/test";

import { collectBoardPreviewThreads } from "./boardPreviewThreads";
import {
  buildPreviewStreamDocument,
  parsePreviewStreamMessage,
  wsOriginFromBase,
} from "./previewStreamDocument";

describe("wsOriginFromBase", () => {
  it("accepts ws and wss origins and rejects non-WebSocket schemes", () => {
    expect(wsOriginFromBase("ws://192.168.1.10:3773/api/preview-stream")).toBe(
      "ws://192.168.1.10:3773",
    );
    expect(wsOriginFromBase("wss://relay.t3.codes/api/preview-stream")).toBe(
      "wss://relay.t3.codes",
    );
    expect(wsOriginFromBase("https://example.com/api/preview-stream")).toBeNull();
    expect(wsOriginFromBase("javascript:alert(1)")).toBeNull();
    expect(wsOriginFromBase("not a url")).toBeNull();
  });
});

describe("buildPreviewStreamDocument", () => {
  it("pins connect-src to wsOrigin and escapes script and tag delimiters", () => {
    const html = buildPreviewStreamDocument(
      {
        access: {
          httpBase: "https://relay.t3.codes/api/preview-stream",
          wsBase: "wss://relay.t3.codes/api/preview-stream",
          query: { wsTicket: "secret-ticket-123" },
          credentials: false,
        },
        threadId: "th-1",
        tabId: "tab-<script>",
        background: "#111111",
      },
      "console.log('</script>ok');",
      "Stopped",
    );
    expect(html).toContain("connect-src wss://relay.t3.codes;");
    expect(html).toContain("<\\/script>ok");
    expect(html).toContain("\\u003cscript>");
    expect(html).not.toContain("tab-<script>");
    expect(html.match(/secret-ticket-123/g)).toHaveLength(1);
    expect(html).toContain("BoardPreviewStream.start(");
  });

  it("falls back to connect-src 'none' when wsBase is invalid", () => {
    const html = buildPreviewStreamDocument(
      {
        access: {
          httpBase: "http://localhost",
          wsBase: "http://localhost",
          query: {},
          credentials: true,
        },
        threadId: "th-1",
        tabId: "tab-1",
        background: "#000000",
      },
      "",
      "Stopped",
    );
    expect(html).toContain("connect-src 'none';");
  });
});

describe("parsePreviewStreamMessage", () => {
  it("decodes valid messages and rejects malformed or unknown payloads", () => {
    expect(
      parsePreviewStreamMessage(JSON.stringify({ type: "status", status: "streaming" })),
    ).toEqual({ type: "status", status: "streaming" });
    expect(parsePreviewStreamMessage(JSON.stringify({ type: "gone" }))).toEqual({ type: "gone" });
    expect(
      parsePreviewStreamMessage(JSON.stringify({ type: "viewport", width: 800, height: 600 })),
    ).toEqual({
      type: "viewport",
      width: 800,
      height: 600,
    });
    expect(
      parsePreviewStreamMessage(
        JSON.stringify({ type: "hostSetup", need: "sandbox", command: "sudo apt install x" }),
      ),
    ).toEqual({ type: "hostSetup", need: "sandbox", command: "sudo apt install x" });
    expect(parsePreviewStreamMessage("{")).toBeNull();
    expect(parsePreviewStreamMessage(JSON.stringify({ type: "unknown" }))).toBeNull();
    expect(
      parsePreviewStreamMessage(JSON.stringify({ type: "viewport", width: "bad" })),
    ).toBeNull();
  });
});

describe("collectBoardPreviewThreads", () => {
  it("deduplicates orchestrator, live family, and free agents in deterministic order", () => {
    const threads = collectBoardPreviewThreads({
      orchestratorThreadId: "th-orch",
      family: [
        { id: "th-orch", title: "Root" },
        { id: "th-1", title: "[T-1] task" },
        { id: "th-2", title: "[T-2] scout" },
      ],
      freeAgents: [{ threadId: "th-2" }, { threadId: "th-free" }, { threadId: "th-missing" }],
      snapshotThreads: [{ id: "th-free", title: "Helper" }],
    });
    expect(threads).toEqual([
      { threadId: "th-orch", title: "Orchestrator" },
      { threadId: "th-1", title: "[T-1] task" },
      { threadId: "th-2", title: "[T-2] scout" },
      { threadId: "th-free", title: "Helper" },
      { threadId: "th-missing", title: "Free agent" },
    ]);
  });
});

describe("external URL validation", () => {
  it("accepts http and https URLs and rejects unsafe schemes", () => {
    expect(normalizeUrl("https://example.com/path")).toBe("https://example.com/path");
    expect(normalizeUrl("localhost:5190")).toBe("http://localhost:5190/");
    expect(normalizeUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeUrl("file:///etc/passwd")).toBeNull();
    expect(normalizeUrl("intent://foo")).toBeNull();
  });
});
