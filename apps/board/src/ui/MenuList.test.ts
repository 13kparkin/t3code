import { describe, expect, it } from "vite-plus/test";

import { focusIndex } from "./MenuList";

const item = (label: string, disabled = false) => ({ label, disabled, onSelect: () => {} });

describe("where a menu puts focus when it opens", () => {
  it.each([
    ["the first item is on", [item("Edit"), item("Archive")], 0],
    ["the first item is off", [item("Move to board…", true), item("Archive")], 1],
    [
      "every item is off, so the menu itself takes focus and Escape still reaches it",
      [item("Move to board…", true)],
      -1,
    ],
  ])("Given %s, then focus goes to the expected item", (_name, items, index) => {
    expect(focusIndex(items)).toBe(index);
  });
});
