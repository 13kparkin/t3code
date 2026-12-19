import { Atom, type AtomRegistry } from "effect/reactivity";

export const SENSITIVE_PATTERN = new RegExp(
  [
    /[\w.+%-]{1,64}@[\w.-]+\.[a-z]{2,}/,
    /\b(?:\d{1,3}\.){3}\d{1,3}\b/,
    /\b(?:sk[-_]|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AIza|AKIA|npm_|hf_)[\w-]{8,}/,
    /\b(?:bearer\s+|[\w-]{0,64}(?:api[_-]?key|token|password|secret)\b["']?\s*[:=]\s*["']?)[\w.+/%=~-]{6,}/,
    /\b(?:t3-pair|agentboard-phone):\/\/\S+/,
  ]
    .map((pattern) => pattern.source)
    .join("|"),
  "gi",
);

export const containsSensitiveText = (text: string): boolean => {
  SENSITIVE_PATTERN.lastIndex = 0;
  return SENSITIVE_PATTERN.test(text);
};

export const broadcastModeAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("broadcast-mode"),
);

export const toggleBroadcastMode = (registry: AtomRegistry.AtomRegistry): boolean => {
  const next = !registry.get(broadcastModeAtom);
  registry.set(broadcastModeAtom, next);
  return next;
};

const MASK_TARGETS =
  "p, li, td, th, code, pre, span, a, dd, div, strong, em, b, h1, h2, h3, h4, h5, h6, button, label";

const directTextOf = (element: Element): string => {
  let text = "";
  for (const child of element.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) text += child.nodeValue ?? "";
  }
  return text;
};

/** Marks elements holding sensitive text with `data-broadcast-mask` while Broadcast mode is active. */
export function observeBroadcastMask(doc: Document): () => void {
  const root = doc.documentElement;
  root.dataset.broadcast = "true";

  const scanElement = (element: Element) => {
    if (element.hasAttribute("data-broadcast-private")) return;
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      element.toggleAttribute("data-broadcast-mask", containsSensitiveText(element.value));
      return;
    }
    if (!element.matches(MASK_TARGETS)) return;
    const isCodeBlock = element.localName === "pre" || element.localName === "code";
    const text =
      isCodeBlock || element.children.length === 0
        ? (element.textContent ?? "")
        : directTextOf(element);
    if (text.length > 0) {
      element.toggleAttribute("data-broadcast-mask", containsSensitiveText(text));
    } else {
      element.removeAttribute("data-broadcast-mask");
    }
  };

  const scanSubtree = (node: Node) => {
    if (node instanceof Element) {
      scanElement(node);
      for (const child of node.querySelectorAll(MASK_TARGETS)) scanElement(child);
      for (const field of node.querySelectorAll("input, textarea")) scanElement(field);
    } else if (node.parentElement !== null) {
      scanElement(node.parentElement);
    }
  };

  const rescanCodeAncestors = (target: Node) => {
    const targetEl = target instanceof Element ? target : target.parentElement;
    if (targetEl === null) return;
    const code = targetEl.closest("code");
    if (code !== null) scanElement(code);
    const pre = targetEl.closest("pre");
    if (pre !== null) scanElement(pre);
  };

  scanSubtree(doc.body);
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "characterData") {
        scanSubtree(record.target);
        rescanCodeAncestors(record.target);
      } else if (record.type === "attributes" && record.target instanceof Element) {
        scanElement(record.target);
      } else {
        record.addedNodes.forEach(scanSubtree);
        rescanCodeAncestors(record.target);
      }
    }
  });
  observer.observe(doc.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["value"],
  });

  const onInput = (event: Event) => {
    if (event.target instanceof Element) scanElement(event.target);
  };
  doc.addEventListener("input", onInput, true);

  return () => {
    observer.disconnect();
    doc.removeEventListener("input", onInput, true);
    delete root.dataset.broadcast;
    for (const masked of doc.querySelectorAll("[data-broadcast-mask]")) {
      masked.removeAttribute("data-broadcast-mask");
    }
  };
}
