import { describe, expect, it } from "vite-plus/test";

import { nextPhones, type PhoneRow, phonesGetNothing, readPhones, withoutTokens } from "./phones";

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

describe("withoutTokens", () => {
  it.each([
    [
      "drops the row with the dead token and keeps the rest",
      file(row("a", "t1"), row("b", "t2")),
      [row("b", "t2")],
    ],
    ["keeps a phone that registered a new token since", file(row("a", "t3"), row("b", "t2")), null],
    ["writes nothing to a missing file", null, null],
  ])("%s", (_, text, rows) => {
    const written = withoutTokens(text, new Set(["t1"]));
    expect(written === null ? null : readPhones(written)).toEqual(rows);
  });
});

describe("phonesGetNothing", () => {
  const phone = [row("me", "t1")];
  it.each([
    ["warns for a registered phone and no key", phone, { path: null, problem: null }, true],
    ["warns for a key file that cannot send", phone, { path: "/k.json", problem: "Bad." }, true],
    ["says nothing once a usable key is set", phone, { path: "/k.json", problem: null }, false],
    ["says nothing with no phone registered", [], { path: null, problem: null }, false],
  ])("%s", (_, phones, key, warns) => {
    expect(phonesGetNothing(phones, key)).toBe(warns);
  });
});
