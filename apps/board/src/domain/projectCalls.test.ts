import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import { slugify } from "./board";
import { parseCallNotes } from "./callNotes";
import {
  parseProjectCallNotes,
  planShares,
  type ProjectCallNotes,
  routedItems,
  sendTargets,
  shareNotes,
} from "./projectCalls";

const NOTES: ProjectCallNotes = {
  callId: "c0ffee11-aaaa",
  asOf: "2026-12-01T10:00:00Z",
  summary: "Acme sync.",
  decisions: ["Rate limit per account"],
  actions: [{ text: "Fix the table", who: "me" }],
  ticketNotes: [
    { board: "api", ticket: "T-1", text: "Ten tries a minute." },
    { board: "web", ticket: "T-1", text: "Toggle label is wrong." },
    { board: "gone", ticket: "T-9", text: "On an archived board." },
  ],
  newWork: [
    { board: null, title: "Status page", why: "Customers asked." },
    { board: "web", title: "Phone layout", why: "Columns overflow." },
  ],
};

describe("project call notes", () => {
  it("Given notes for two boards, when planned, then each board gets only its items and the rest wait under No board", () => {
    expect(planShares(NOTES, ["api", "web", "infra"])).toEqual({
      shares: [
        { board: "api", items: [{ list: "ticketNotes", index: 0 }] },
        {
          board: "web",
          items: [
            { list: "ticketNotes", index: 1 },
            { list: "newWork", index: 1 },
          ],
        },
      ],
      unrouted: [
        { list: "ticketNotes", index: 2 },
        { list: "newWork", index: 0 },
      ],
    });
  });

  it("Given a share, when its notes are built, then they decode as the board's plain CallNotes under the share id", () => {
    const share = shareNotes(NOTES, "share-1", [
      { list: "ticketNotes", index: 1 },
      { list: "newWork", index: 1 },
    ]);
    expect(Result.getOrThrow(parseCallNotes(JSON.stringify(share)))).toEqual({
      callId: "share-1",
      asOf: NOTES.asOf,
      summary: NOTES.summary,
      decisions: NOTES.decisions,
      actions: NOTES.actions,
      ticketNotes: [{ ticket: "T-1", text: "Toggle label is wrong." }],
      newWork: [{ title: "Phone layout", why: "Columns overflow." }],
    });
  });

  it("Given a router file over a board's limit or naming a bad folder, when parsed, then it fails naming why", () => {
    const five = Array.from({ length: 5 }, (_, index) => ({
      board: "api",
      ticket: `T-${index}`,
      text: "x",
    }));
    expect(parseProjectCallNotes(JSON.stringify({ ...NOTES, ticketNotes: five }))).toEqual(
      Result.fail(
        "notes.json is invalid: ticketNotes Expected a value with a length of at most 4 (for api)",
      ),
    );
    const evil = { ...NOTES, newWork: [{ board: "../web", title: "x", why: "x" }] };
    expect(Result.isFailure(parseProjectCallNotes(JSON.stringify(evil)))).toBe(true);
    expect(Result.getOrThrow(parseProjectCallNotes(JSON.stringify(NOTES)))).toEqual(NOTES);
    const longFolder = slugify(
      "Customer onboarding redesign for the enterprise tier and partner portal",
    );
    const long = { ...NOTES, newWork: [{ board: longFolder, title: "x", why: "x" }] };
    expect(Result.isSuccess(parseProjectCallNotes(JSON.stringify(long)))).toBe(true);
  });

  it("Given 4 ticket notes on each of two boards and 6 new work on no board, when parsed, then it passes, since the limits are per board", () => {
    const notes = (board: string) =>
      Array.from({ length: 4 }, (_, index) => ({ board, ticket: `T-${index}`, text: "x" }));
    const full = {
      ...NOTES,
      ticketNotes: [...notes("api"), ...notes("web")],
      newWork: Array.from({ length: 6 }, (_, index) => ({
        board: null,
        title: `W${index}`,
        why: "x",
      })),
    };
    expect(Result.getOrThrow(parseProjectCallNotes(JSON.stringify(full))).ticketNotes).toHaveLength(
      8,
    );
    const seventh = { ...full, newWork: [...full.newWork, { board: null, title: "W6", why: "x" }] };
    expect(parseProjectCallNotes(JSON.stringify(seventh))).toEqual(
      Result.fail(
        "notes.json is invalid: newWork Expected a value with a length of at most 6 (for no board)",
      ),
    );
  });

  it("Given a re-route, when items are read, then the item is on its newest board and the first share stays", () => {
    const shares = [
      { id: NOTES.callId, board: "api", items: [{ list: "ticketNotes", index: 0 }], at: "t" },
      { id: "share-2", board: "web", items: [{ list: "ticketNotes", index: 0 }], at: "t" },
      { id: "share-3", board: "api", items: [{ list: "newWork", index: 0 }], at: "t" },
    ] as const;
    expect(routedItems(NOTES, shares).map((item) => item.board)).toEqual([
      "web",
      null,
      null,
      "api",
      null,
    ]);
  });

  it("Given Send to…, when the item is a ticket note, then only boards that hold its key are offered", () => {
    const boards = [
      { folder: "api", keys: new Set(["T-1", "T-2"]) },
      { folder: "web", keys: new Set(["T-3"]) },
      { folder: "infra", keys: new Set(["T-1"]) },
    ];
    expect(sendTargets(NOTES, { list: "ticketNotes", index: 0 }, boards, "api")).toEqual(["infra"]);
    expect(sendTargets(NOTES, { list: "newWork", index: 0 }, boards, null)).toEqual([
      "api",
      "web",
      "infra",
    ]);
  });
});
