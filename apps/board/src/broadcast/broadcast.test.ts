import { describe, expect, it, vi } from "vite-plus/test";

import { containsSensitiveText, observeBroadcastMask } from "./broadcast";

describe("broadcast mode", () => {
  it("detects emails, IPs, tokens, and pairing links", () => {
    expect(containsSensitiveText("Contact alice@example.com")).toBe(true);
    expect(containsSensitiveText("Host 192.168.1.42")).toBe(true);
    expect(containsSensitiveText("ghp_aBC3dEF7hJK9mNP2qRS4tUV6wXY8zAB01234")).toBe(true);
    expect(containsSensitiveText("agentboard-phone://pair?code=secret123")).toBe(true);
    expect(containsSensitiveText("t3-pair://connect/abc")).toBe(true);
    expect(containsSensitiveText("Normal board card title")).toBe(false);
  });

  it("re-scans enclosing code and pre ancestors on streaming token span mutations", () => {
    type FakeRecord = {
      type: "childList" | "characterData";
      target: FakeElement;
      addedNodes: FakeElement[];
    };
    const observer = {
      callback: null as ((records: ReadonlyArray<FakeRecord>) => void) | null,
    };
    class FakeElement {
      localName: string;
      children: FakeElement[] = [];
      childNodes: Array<{ nodeType?: number; nodeValue?: string; textContent?: string }> = [];
      parentElement: FakeElement | null = null;
      private attrs = new Set<string>();
      dataset: Record<string, string> = {};
      constructor(tag: string) {
        this.localName = tag;
      }
      hasAttribute(a: string) {
        return this.attrs.has(a);
      }
      toggleAttribute(a: string, force?: boolean) {
        if (force) this.attrs.add(a);
        else this.attrs.delete(a);
        return Boolean(force);
      }
      removeAttribute(a: string) {
        this.attrs.delete(a);
      }
      matches(sel: string) {
        return sel
          .split(",")
          .map((s) => s.trim())
          .includes(this.localName);
      }
      querySelectorAll() {
        return [];
      }
      closest(tag: string): FakeElement | null {
        let cur: FakeElement | null = this;
        while (cur !== null) {
          if (cur.localName === tag) return cur;
          cur = cur.parentElement;
        }
        return null;
      }
      get textContent(): string {
        return this.childNodes.map((c) => c.nodeValue ?? c.textContent ?? "").join("");
      }
    }
    class FakeInput {
      value = "";
    }

    vi.stubGlobal("Element", FakeElement);
    vi.stubGlobal("HTMLInputElement", FakeInput);
    vi.stubGlobal("HTMLTextAreaElement", FakeInput);
    vi.stubGlobal("Node", { TEXT_NODE: 3 });
    vi.stubGlobal(
      "MutationObserver",
      class {
        constructor(cb: (records: ReadonlyArray<FakeRecord>) => void) {
          observer.callback = cb;
        }
        observe() {}
        disconnect() {}
      },
    );

    try {
      const pre = new FakeElement("pre");
      const code = new FakeElement("code");
      const line = new FakeElement("span");
      const tok1 = { nodeType: 3, nodeValue: "ghp_aBC3dEF7" };
      const tok2 = new FakeElement("span");
      tok2.childNodes = [{ nodeType: 3, nodeValue: "hJK9mNP2qRS4tUV6wXY8zAB01234" }];
      tok2.parentElement = line;
      line.childNodes = [tok1, tok2];
      line.children = [tok2];
      line.parentElement = code;
      code.childNodes = [line];
      code.children = [line];
      code.parentElement = pre;
      pre.childNodes = [code];
      pre.children = [code];
      const body = new FakeElement("body");
      body.childNodes = [pre];
      body.children = [pre];
      const doc = {
        documentElement: new FakeElement("html"),
        body,
        querySelectorAll: () => [],
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };

      // SAFETY: Fake minimal Document satisfies the DOM methods observeBroadcastMask invokes.
      const stop = observeBroadcastMask(doc as unknown as Document);
      expect(observer.callback).not.toBeNull();
      // Streaming childList update inside <pre><code><span class="line">
      observer.callback?.([{ type: "childList", target: line, addedNodes: [tok2] }]);
      expect(code.hasAttribute("data-broadcast-mask")).toBe(true);
      expect(pre.hasAttribute("data-broadcast-mask")).toBe(true);

      // Character data update clears masking once token is removed
      tok1.nodeValue = "prefix ";
      tok2.childNodes = [{ nodeType: 3, nodeValue: "safe" }];
      observer.callback?.([{ type: "characterData", target: tok2, addedNodes: [] }]);
      expect(code.hasAttribute("data-broadcast-mask")).toBe(false);
      expect(pre.hasAttribute("data-broadcast-mask")).toBe(false);
      stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
