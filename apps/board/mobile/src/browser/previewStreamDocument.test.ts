import { describe, expect, it } from "vite-plus/test";

import { collectBoardPreviewThreads } from "./boardPreviewThreads";
import { safeExternalUrl, safeTypedExternalUrl } from "./externalUrl";
import {
  buildPreviewStreamDocument,
  parsePreviewStreamMessage,
  wsOriginFromBase,
} from "./previewStreamDocument";

describe("wsOriginFromBase", () => {
  it("accepts safe ws and wss origins and rejects CSP injection or non-WebSocket schemes", () => {
    expect(wsOriginFromBase("ws://192.168.1.10:3773/api/preview-stream")).toBe(
      "ws://192.168.1.10:3773",
    );
    expect(wsOriginFromBase("ws://[::1]:3773/api/preview-stream")).toBe("ws://[::1]:3773");
    expect(wsOriginFromBase("wss://relay.t3.codes/api/preview-stream")).toBe(
      "wss://relay.t3.codes",
    );
    expect(wsOriginFromBase("wss://host.example.com")).toBe("wss://host.example.com");
    expect(wsOriginFromBase('ws://a"b.com')).toBeNull();
    expect(wsOriginFromBase("ws://a;b.com")).toBeNull();
    expect(wsOriginFromBase("ws://a%22b.com")).toBeNull();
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
  it("accepts only explicit http and https URLs without credentials or control characters for untrusted tab URLs", () => {
    expect(safeExternalUrl("https://example.com/path")).toBe("https://example.com/path");
    expect(safeExternalUrl("http://192.168.1.10:3773/")).toBe("http://192.168.1.10:3773/");
    expect(safeExternalUrl("example.com/path")).toBeNull();
    expect(safeExternalUrl("localhost:5190")).toBeNull();
    expect(safeExternalUrl("javascript:alert(1)@evil.com")).toBeNull();
    expect(safeExternalUrl("mailto:user@example.com")).toBeNull();
    expect(safeExternalUrl("intent:foo@evil.com")).toBeNull();
    expect(safeExternalUrl("tel:12345")).toBeNull();
    expect(safeExternalUrl("file:/etc/passwd")).toBeNull();
    expect(safeExternalUrl("https://github.com@evil.com/path")).toBeNull();
    expect(safeExternalUrl("https://example.com\r\n/foo")).toBeNull();
  });

  it("allows bare hosts and host:port while rejecting non-http schemes, credentials, and control characters", () => {
    expect(safeTypedExternalUrl("https://example.com/path")).toBe("https://example.com/path");
    expect(safeTypedExternalUrl("localhost:5190")).toBe("http://localhost:5190/");
    expect(safeTypedExternalUrl("example.com:8080")).toBe("https://example.com:8080/");
    expect(safeTypedExternalUrl("example.com/path")).toBe("https://example.com/path");
    expect(safeTypedExternalUrl("[::1]:5190/test")).toBe("http://[::1]:5190/test");
    expect(safeTypedExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeTypedExternalUrl("javascript:alert(1)@evil.com")).toBeNull();
    expect(safeTypedExternalUrl("mailto:user@example.com")).toBeNull();
    expect(safeTypedExternalUrl("intent:foo@evil.com")).toBeNull();
    expect(safeTypedExternalUrl("tel:12345")).toBeNull();
    expect(safeTypedExternalUrl("file:/etc/passwd")).toBeNull();
    expect(safeTypedExternalUrl("file:///etc/passwd")).toBeNull();
    expect(safeTypedExternalUrl("data:text/html,hi")).toBeNull();
    expect(safeTypedExternalUrl("content://media/1")).toBeNull();
    expect(safeTypedExternalUrl("https://github.com@evil.com/path")).toBeNull();
    expect(safeTypedExternalUrl("https://example.com\r\n/foo")).toBeNull();
  });
});
