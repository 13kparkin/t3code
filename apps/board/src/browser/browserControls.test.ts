import { AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  browserZoomByTabAtom,
  clampZoom,
  formatAnnotationMessage,
  MAX_BROWSER_ZOOM,
  MIN_BROWSER_ZOOM,
  normalizeDragRect,
  pruneTabZoom,
  setTabZoom,
  shouldOpenFind,
  stepZoom,
  zoomFactor,
  zoomForTab,
} from "./browserControls";

describe("browserControls", () => {
  it("clamps and steps zoom within bounds", () => {
    expect(clampZoom(10)).toBe(MIN_BROWSER_ZOOM);
    expect(clampZoom(999)).toBe(MAX_BROWSER_ZOOM);
    expect(stepZoom(100, 1)).toBe(110);
    expect(stepZoom(100, -1)).toBe(90);
    expect(stepZoom(MIN_BROWSER_ZOOM, -1)).toBe(MIN_BROWSER_ZOOM);
    expect(stepZoom(MAX_BROWSER_ZOOM, 1)).toBe(MAX_BROWSER_ZOOM);
    expect(zoomFactor(125)).toBe(1.25);
  });

  it("normalizes drag rectangles in either direction and formats annotation feedback", () => {
    const rect = normalizeDragRect(300, 200, 100, 100, 400, 400);
    expect(rect).toEqual({ x: 25, y: 25, width: 50, height: 25 });
    expect(
      formatAnnotationMessage({
        rect,
        note: "  Button alignment is off  ",
        threadId: "t-1",
        tabId: "tab-2",
      }),
    ).toBe(
      "Browser annotation on tab tab-2 (thread t-1) at region (25%, 25%, 50%×25%):\nButton alignment is off",
    );
    expect(
      formatAnnotationMessage({
        rect: { x: 10, y: 20, width: 0, height: 0 },
        note: "Typo here",
        threadId: "t-1",
        tabId: "tab-2",
      }),
    ).toBe("Browser annotation on tab tab-2 (thread t-1) at point (10%, 20%):\nTypo here");
  });

  it("opens find on Ctrl+F or Cmd+F only", () => {
    expect(shouldOpenFind({ key: "f", ctrlKey: true, metaKey: false })).toBe(true);
    expect(shouldOpenFind({ key: "F", ctrlKey: false, metaKey: true })).toBe(true);
    expect(shouldOpenFind({ key: "f", ctrlKey: false, metaKey: false })).toBe(false);
    expect(shouldOpenFind({ key: "k", ctrlKey: true, metaKey: false })).toBe(false);
  });

  it("tracks and prunes zoom per tab independently", () => {
    const registry = AtomRegistry.make();
    setTabZoom(registry, "tab-a", 120);
    expect(zoomForTab(registry.get(browserZoomByTabAtom), "tab-a")).toBe(120);
    expect(zoomForTab(registry.get(browserZoomByTabAtom), "tab-b")).toBe(100);
    setTabZoom(registry, "tab-a", 100);
    expect("tab-a" in registry.get(browserZoomByTabAtom)).toBe(false);
    setTabZoom(registry, "tab-b", 90);
    pruneTabZoom(registry, "tab-b");
    expect("tab-b" in registry.get(browserZoomByTabAtom)).toBe(false);
  });
});
