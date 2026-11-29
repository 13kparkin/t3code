import { describe, expect, it } from "vite-plus/test";

import { nextPhones, type PhoneRow, readPhones } from "./phones";

const row = (
  deviceId: string,
  token: string,
  updatedAt = "2026-11-29T10:00:00.000Z",
): PhoneRow => ({
  deviceId,
  token,
  name: "Pixel 9",
  updatedAt,
});
const file = (...rows: ReadonlyArray<PhoneRow>) => `${JSON.stringify(rows, null, 2)}\n`;

describe("nextPhones", () => {
  it.each([
    ["adds the first row to a missing file", null, row("me", "t1"), [row("me", "t1")]],
    [
      "keeps other phones' rows",
      file(row("other", "t9")),
      row("me", "t1"),
      [row("other", "t9"), row("me", "t1")],
    ],
    [
      "replaces a rotated token, leaving one row",
      file(row("other", "t9"), row("me", "t1")),
      row("me", "t2", "2026-11-29T11:00:00.000Z"),
      [row("other", "t9"), row("me", "t2", "2026-11-29T11:00:00.000Z")],
    ],
    [
      "removes the row on disable",
      file(row("other", "t9"), row("me", "t1")),
      null,
      [row("other", "t9")],
    ],
  ])("%s", (_, text, next, rows) => {
    const written = nextPhones(text, "me", next);
    expect(written === null ? null : readPhones(written)).toEqual(rows);
  });

  it.each([
    ["the same token and name", file(row("me", "t1")), row("me", "t1", "2026-11-29T12:00:00.000Z")],
    ["a disable with no row", file(row("other", "t9")), null],
  ])("writes nothing for %s", (_, text, next) => {
    expect(nextPhones(text, "me", next)).toBeNull();
  });
});
