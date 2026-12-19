import { SETTINGS_PAGES } from "@agent-board/app/domain/settingsPages";
import { describe, expect, it } from "vite-plus/test";

import { PHONE_SETTINGS_PAGE_IDS, settingsLayout, settingsView } from "./settingsNav";

describe("settingsLayout", () => {
  it("switches to split at 560dp measured container width", () => {
    expect(settingsLayout(559)).toBe("stack");
    expect(settingsLayout(560)).toBe("split");
    expect(settingsLayout(601)).toBe("split");
    expect(settingsLayout(461)).toBe("stack");
  });
});

describe("settingsView", () => {
  it("reports measuring before onLayout supplies a container width", () => {
    expect(settingsView(null, null, "usage")).toEqual({ kind: "measuring" });
    expect(settingsView(null, "phone", "usage")).toEqual({ kind: "measuring" });
  });

  it("derives list and detail on narrow containers", () => {
    expect(settingsView(411, null, "usage")).toEqual({ kind: "list" });
    expect(settingsView(411, "phone", "usage")).toEqual({ kind: "detail", page: "phone" });
  });

  it("shows the first page on split when nothing is picked, or the picked page", () => {
    expect(settingsView(601, null, "usage")).toEqual({ kind: "split", page: "usage" });
    expect(settingsView(601, "phone", "usage")).toEqual({ kind: "split", page: "phone" });
  });
});

describe("PHONE_SETTINGS_PAGE_IDS", () => {
  it("covers every desktop SETTINGS_PAGES id plus usage with no duplicates", () => {
    const unique = new Set(PHONE_SETTINGS_PAGE_IDS);
    expect(unique.size).toBe(PHONE_SETTINGS_PAGE_IDS.length);
    for (const entry of SETTINGS_PAGES) {
      expect(unique.has(entry.id)).toBe(true);
    }
    expect(unique.has("usage")).toBe(true);
  });
});
