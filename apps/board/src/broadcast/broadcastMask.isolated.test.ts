import { describe, expect, it, vi } from "vite-plus/test";

import { observeBroadcastMask } from "./broadcast";

interface FakeRecord {
  readonly type: "childList" | "characterData";
  readonly target: FakeElement;
  readonly addedNodes: ReadonlyArray<FakeElement>;
}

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
    if (this.localName === tag) return this;
    for (let cur = this.parentElement; cur !== null; cur = cur.parentElement) {
      if (cur.localName === tag) return cur;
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

type FakeCallback = (records: ReadonlyArray<FakeRecord>) => void;

interface ObserverBox {
  callback: FakeCallback | null;
}

interface FakeDocumentShape {
  documentElement: FakeElement;
  body: FakeElement;
  querySelectorAll: () => [];
  addEventListener: () => void;
  removeEventListener: () => void;
}

describe("observeBroadcastMask", () => {
  it("re-scans enclosing code and pre ancestors on streaming token span mutations", () => {
    const observer: ObserverBox = { callback: null };

    vi.stubGlobal("Element", FakeElement);
    vi.stubGlobal("HTMLInputElement", FakeInput);
    vi.stubGlobal("HTMLTextAreaElement", FakeInput);
    vi.stubGlobal("Node", { TEXT_NODE: 3 });
    vi.stubGlobal(
      "MutationObserver",
      class {
        constructor(cb: FakeCallback) {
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
      const fakeDoc: FakeDocumentShape & {
        // SAFETY: Marker keeps structural overlap with Partial<Document> for test double.
        [K in keyof Omit<Document, keyof FakeDocumentShape>]?: Document[K];
      } = {
        documentElement: new FakeElement("html"),
        body,
        querySelectorAll: () => [],
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
      // SAFETY: FakeDocumentShape implements every Document member observeBroadcastMask reads.
      const toDoc = <T extends FakeDocumentShape>(d: T) => d as T & Document;
      const stop = observeBroadcastMask(toDoc(fakeDoc));
      expect(observer.callback).not.toBeNull();
      // Streaming childList update inside <pre><code><span class="line">
      observer.callback?.([{ type: "childList", target: line, addedNodes: [tok2] }]);
      expect(code.hasAttribute("data-broadcast-mask")).toBe(true);
      expect(pre.hasAttribute("data-broadcast-mask")).toBe(true);

      // Character data update clears masking once both token halves are gone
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
