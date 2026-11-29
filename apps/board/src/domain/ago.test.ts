import { describe, expect, it } from "vite-plus/test";

import { ago } from "./ago";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

describe("ago", () => {
  it.each([
    [30_000, "now"],
    [MINUTE, "1 min. ago"],
    [14 * MINUTE + 59_000, "14 min. ago"],
    [60 * MINUTE, "1 hr. ago"],
    [5 * 60 * MINUTE, "5 hr. ago"],
    [DAY, "yesterday"],
    [3 * DAY, "3 days ago"],
    [30 * DAY, "last mo."],
    [70 * DAY, "2 mo. ago"],
    [365 * DAY, "last yr."],
    [4 * 365 * DAY, "4 yr. ago"],
  ])("%d ms back reads %s, as Intl's en short form does", (elapsed, expected) => {
    expect(ago(new Date(NOW - elapsed).toISOString(), NOW)).toBe(expected);
  });

  it("reads now for a time it cannot parse", () => {
    expect(ago("not a time", NOW)).toBe("now");
  });
});
