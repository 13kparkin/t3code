import * as Result from "effect/Result";
import type * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  buildersMessage,
  cloudSettings,
  isArchivedBoard,
  ledgerLost,
  MAX_STOPPED_SUPERVISORS,
  parseBoard,
  parseBoardForLoad,
  parseDocs,
  serializeBoard,
  slugify,
  stoppedSupervisorsMap,
  uniqueSlug,
  withStoppedSupervisor,
} from "./board";

const valid = {
  id: "7f4c2a6e-0d3b-4e3b-9a55-0b7a4c1d2e90",
  slug: "claude-connector",
  name: "Claude connector",
  projectId: "586df7d0-cfc5-44b8-957a-ae03fb872e67",
  orchestratorThreadId: null,
  createdAt: "2026-11-20T06:00:00.000Z",
  archived: false,
  builderCap: 2,
  docs: [{ name: "spec.md", sentAt: "2026-11-20T06:05:00.000Z" }],
};

describe("parseBoard", () => {
  it("Given a valid board.json, when decoded, then it returns the board", () => {
    const result = parseBoard(JSON.stringify(valid));
    expect(Result.isSuccess(result) && result.success.name).toBe("Claude connector");
  });

  it("Given a board.json whose orchestrator thread is set, when decoded, then it keeps the id", () => {
    const result = parseBoard(JSON.stringify({ ...valid, orchestratorThreadId: "thread:x" }));
    expect(Result.isSuccess(result) && result.success.orchestratorThreadId).toBe("thread:x");
  });

  it("Given a board.json with no name, when decoded, then the error names the name field", () => {
    const { name: _name, ...withoutName } = valid;
    const result = parseBoard(JSON.stringify(withoutName));
    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) {
      expect(result.failure.fields).toEqual(["name"]);
      expect(result.failure.message).toContain("name");
    }
  });

  it("Given a board.json from before Prefer cloud, when decoded, then cloud is off with a cloud cap of 5, and builderCap stays the local cap", () => {
    const result = parseBoard(JSON.stringify(valid));
    if (!Result.isSuccess(result)) throw new Error("expected a board");
    expect(cloudSettings(result.success)).toEqual({
      preferCloud: false,
      cloudBuilderCap: 5,
      antigravityProject: null,
    });
    expect(buildersMessage(result.success)).toBe("Builders: prefer cloud off, cloud 5, local 2.");
  });

  it("Given supervisors on or off, when decoded or repaired, then boolean values roundtrip, bad values drop with a warning, and buildersMessage includes the state only when set", () => {
    const on = parseBoard(JSON.stringify({ ...valid, supervisors: true }));
    if (!Result.isSuccess(on)) throw new Error("expected board");
    expect(on.success.supervisors).toBe(true);
    expect(buildersMessage(on.success)).toBe(
      "Builders: prefer cloud off, cloud 5, local 2, supervisors on.",
    );
    expect(buildersMessage(on.success, "/p/.agentboard/b")).toBe(
      "Builders: prefer cloud off, cloud 5, local 2, supervisors on. Read /p/.agentboard/b/bin/supervisor-rules.md before you start work.",
    );

    const off = parseBoard(JSON.stringify({ ...valid, supervisors: false }));
    if (!Result.isSuccess(off)) throw new Error("expected board");
    expect(buildersMessage(off.success, "/p/.agentboard/b")).toBe(
      "Builders: prefer cloud off, cloud 5, local 2, supervisors off.",
    );

    const repaired = parseBoardForLoad(JSON.stringify({ ...valid, supervisors: "yes" }));
    expect(repaired.ok).toBe(true);
    if (repaired.ok) {
      expect(repaired.board.supervisors).toBeUndefined();
      expect(repaired.warnings?.map((warning) => warning.field)).toEqual(["supervisors"]);
    }
  });

  it("Given the cloud fields, when decoded, then they are kept, and a cloud cap of 0 or over 100 is a bad field", () => {
    const cloud = { preferCloud: true, cloudBuilderCap: 100, antigravityProject: "My Project" };
    const result = parseBoard(JSON.stringify({ ...valid, ...cloud }));
    if (!Result.isSuccess(result)) throw new Error("expected a board");
    expect(cloudSettings(result.success)).toEqual(cloud);
    expect(buildersMessage(result.success)).toBe(
      "Builders: prefer cloud on, cloud 100, local 2, agy project My Project.",
    );
    expect(Result.isSuccess(parseBoard(JSON.stringify({ ...valid, cloudBuilderCap: 24 })))).toBe(
      true,
    );
    for (const cloudBuilderCap of [0, 101]) {
      const bad = parseBoard(JSON.stringify({ ...valid, cloudBuilderCap }));
      expect(Result.isFailure(bad) && bad.failure.fields).toEqual(["cloudBuilderCap"]);
    }
    for (const antigravityProject of ["-flag", "a..b", "", "bad\nname"]) {
      const bad = parseBoard(JSON.stringify({ ...valid, antigravityProject }));
      expect(Result.isFailure(bad) && bad.failure.fields).toEqual(["antigravityProject"]);
    }
  });

  it("Given a board.json with two bad fields, when decoded, then the error names both", () => {
    const result = parseBoard(JSON.stringify({ ...valid, archived: "yes", builderCap: 0 }));
    expect(Result.isFailure(result) && result.failure.fields).toEqual(["archived", "builderCap"]);
  });

  it("Given role targets, when decoded, then each role keeps its model and effort, and an empty model is a bad field", () => {
    const roleTargets = {
      reviewer: { model: "claude-opus-5-5", effort: "high" },
      sonic: { model: "claude-sonnet-5-5" },
    };
    const result = parseBoard(JSON.stringify({ ...valid, roleTargets }));
    expect(Result.isSuccess(result) && result.success.roleTargets).toEqual(roleTargets);
    const bad = parseBoard(JSON.stringify({ ...valid, roleTargets: { reviewer: { model: "" } } }));
    expect(Result.isFailure(bad) && bad.failure.fields).toEqual(["roleTargets"]);
  });

  it("Given a board with two calls, when decoded, then both calls keep their fields", () => {
    const calls = [
      { id: "c1", title: "Design sync", start: "2026-11-26T15:00:00.000Z", app: "zoom" },
      { id: "c2", title: "Standup", start: "2026-11-27T09:30:00+01:00", app: "edge" },
    ];
    const result = parseBoard(JSON.stringify({ ...valid, calls }));
    expect(Result.isSuccess(result) && result.success.calls).toEqual(calls);
  });

  it.each([
    ["an unknown app", { app: "skype" }],
    ["a start that is not a date", { start: "tomorrow 10:00" }],
  ])("Given a call with %s, when decoded, then the error names the calls field", (_case, bad) => {
    const call = { id: "c1", title: "Design sync", start: "2026-11-26T15:00:00.000Z", app: "zoom" };
    const result = parseBoard(JSON.stringify({ ...valid, calls: [{ ...call, ...bad }] }));
    expect(Result.isFailure(result) && result.failure.fields).toEqual(["calls"]);
  });

  it("Given text that is not JSON, when decoded, then it fails without naming a field", () => {
    const result = parseBoard("{ nope");
    expect(Result.isFailure(result) && result.failure.fields).toEqual([]);
  });

  it("Given a board, when serialized and decoded again, then nothing changes", () => {
    const first = parseBoard(JSON.stringify(valid));
    if (!Result.isSuccess(first)) throw new Error("fixture must decode");
    const again = parseBoard(serializeBoard(first.success));
    expect(Result.isSuccess(again) && again.success).toEqual(first.success);
  });
});

describe("parseDocs", () => {
  it("Given a docs.json array, when decoded, then each entry keeps its name and time", () => {
    const docs = [{ name: "image.png", sentAt: "2026-11-21T06:00:00.000Z" }];
    expect(parseDocs(JSON.stringify(docs))).toEqual(Result.succeed(docs));
  });

  it("Given a docs.json entry with no name, when decoded, then the failure names docs.json and the field", () => {
    expect(parseDocs('[{"sentAt":"2026-11-21T06:00:00.000Z"}]')).toEqual(
      Result.fail({ message: "docs.json is invalid: 0.name Missing key" }),
    );
  });
});

describe("slugify", () => {
  it("Given Claude connector, when slugified, then it is claude-connector", () => {
    expect(slugify("Claude connector")).toBe("claude-connector");
  });

  it("Given symbols and edge spaces, when slugified, then only letters and digits stay", () => {
    expect(slugify("  Claude / connector!  ")).toBe("claude-connector");
  });

  it("Given a name with no letters or digits, when slugified, then it falls back to board", () => {
    expect(slugify("!!!")).toBe("board");
  });
});

describe("parseBoardForLoad", () => {
  const load = (fields: Readonly<Record<string, Schema.Json>>) =>
    parseBoardForLoad(JSON.stringify({ ...valid, ...fields }));

  it("Given caps out of range, when loaded, then they are clamped or defaulted with a warning each", () => {
    const high = load({ builderCap: 24, cloudBuilderCap: 200 });
    expect(high).toMatchObject({ ok: true, board: { builderCap: 16, cloudBuilderCap: 100 } });
    expect(high.ok && high.warnings?.map((warning) => warning.field)).toEqual([
      "builderCap",
      "cloudBuilderCap",
    ]);
    const low = load({ builderCap: 0, cloudBuilderCap: 2.5 });
    expect(low.ok && [low.board.builderCap, low.board.cloudBuilderCap]).toEqual([2, undefined]);
    expect(low.ok && low.warnings).toHaveLength(2);
  });

  it("Given bad optional fields, when loaded, then only those are dropped, each with a warning", () => {
    const result = load({ reviewTemplate: 123, preferCloud: true, calls: "none" });
    if (!result.ok) throw new Error(result.issue.message);
    expect(result.board.preferCloud).toBe(true);
    expect(result.board.docs).toEqual(valid.docs);
    expect(result.board).not.toHaveProperty("reviewTemplate");
    expect(result.board).not.toHaveProperty("calls");
    expect(result.warnings?.map((warning) => warning.field)).toEqual(["reviewTemplate", "calls"]);
  });

  const call = { id: "c1", title: "Design sync", start: "2026-11-26T15:00:00.000Z", app: "zoom" };

  it("Given collections with one bad entry each, when loaded, then the good entries stay and the warning names the bad one", () => {
    const agent = { threadId: "t-1", x: 0, y: 0 };
    const result = load({
      calls: [call, { ...call, id: "c2", app: "skype" }],
      freeAgents: [agent, { threadId: "" }],
      docs: [...valid.docs, { name: "x" }],
      hiddenAdditions: ["a", 1],
      roleTargets: { reviewer: { model: "m" }, scout: { model: "" } },
      roleDefaults: { reviewer: { model: "m" }, scout: 1 },
      cardStates: { "T-1": "done", "T-2": "gone" },
    });
    expect(result).toMatchObject({
      ok: true,
      board: {
        calls: [call],
        freeAgents: [agent],
        docs: valid.docs,
        hiddenAdditions: ["a"],
        roleTargets: { reviewer: { model: "m" } },
        roleDefaults: { reviewer: { model: "m" } },
        cardStates: { "T-1": "done" },
      },
    });
    const messages = result.ok ? (result.warnings ?? []).map((warning) => warning.message) : [];
    expect(messages).toHaveLength(7);
    expect(messages.join("\n")).toMatch(/calls: 1 invalid entry ignored \(entry 2\)/);
    expect(messages.join("\n")).toMatch(/cardStates: 1 invalid entry ignored \(T-2\)/);
  });

  it.each(["settingRequests", "roleRequests"] as const)(
    "Given a bad %s entry, when loaded, then its id stays resolved",
    (field) => {
      const result = load({ [field]: { a: "Applied: x", b: 1, c: "" } });
      if (!result.ok) throw new Error(result.issue.message);
      expect(result.board[field]).toEqual({
        a: "Applied: x",
        b: "Unreadable result",
        c: "Unreadable result",
      });
      expect(result.warnings?.[0]?.message).toContain("(b, c)");
      expect(ledgerLost(result.board[field])).toBe(false);
    },
  );

  it.each([
    ["settingRequests", []],
    ["settingRequests", "x"],
    ["roleRequests", null],
  ] as const)(
    "Given %s that is %j, when loaded, saved and loaded again, then the ledger stays lost and warned",
    (field, value) => {
      const result = load({ [field]: value });
      if (!result.ok) throw new Error(result.issue.message);
      const again = parseBoardForLoad(serializeBoard(result.board));
      for (const loaded of [result, again]) {
        expect(loaded.ok && ledgerLost(loaded.board[field])).toBe(true);
        expect(loaded.ok && loaded.warnings?.map((warning) => warning.field)).toEqual([field]);
      }
    },
  );

  it("Given 1e999 as a cap or an unknown value, when loaded, then the board opens", () => {
    const text = JSON.stringify({ ...valid, cloudBuilderCap: 200 });
    const huge = parseBoardForLoad(text.replace("200", "1e999"));
    expect(huge.ok && huge.board).not.toHaveProperty("cloudBuilderCap");
    expect(huge.ok && huge.warnings?.[0]?.message).toContain("was Infinity");
    const unknown = parseBoardForLoad(text.replace("{", '{"other":1e999,'));
    expect(unknown).toMatchObject({ ok: true, board: { cloudBuilderCap: 100 } });
  });

  it("Given a very long bad value, when loaded, then the warnings echo at most 40 characters of it", () => {
    const long = "x".repeat(2000);
    const result = load({ builderCap: long, cardStates: { [long]: "gone" } });
    const messages = result.ok ? (result.warnings ?? []).map((warning) => warning.message) : [];
    expect(messages).toHaveLength(2);
    for (const message of messages) {
      expect(message).toContain("…");
      expect(message).not.toContain("x".repeat(40));
    }
  });

  it("Given a local cap over the limit, when loaded, then the warning says only the app shows the limit", () => {
    const result = load({ builderCap: 24 });
    expect(result.ok && result.warnings?.[0]?.message).toContain(
      "the app shows 16; save to apply it",
    );
  });

  it.each([
    ["bad JSON", "{ nope"],
    ["an array", "[]"],
    ["a bad identity field", JSON.stringify({ ...valid, id: "", cloudBuilderCap: 200 })],
  ])("Given %s, when loaded, then it is an issue", (_name, text) => {
    expect(parseBoardForLoad(text).ok).toBe(false);
  });
});

describe("uniqueSlug", () => {
  it.each([
    ["no clash", [], "claude-connector"],
    ["the slug taken", ["claude-connector"], "claude-connector-2"],
    ["2 taken too", ["claude-connector", "claude-connector-2"], "claude-connector-3"],
  ])("Given %s, when slugified, then it is %s", (_clash, taken, expected) => {
    expect(uniqueSlug("Claude connector", taken)).toBe(expected);
  });
});

describe("isArchivedBoard", () => {
  const listed = (archived: boolean) => ({
    ok: true as const,
    folder: "b",
    board: { ...valid, archived },
  });
  const broken = { ok: false as const, folder: "b", issue: { fields: [], message: "bad" } };

  it.each([
    ["a live board of a live project", null, listed(false), false],
    ["an archived board", null, listed(true), true],
    ["a live board of an archived project", "2026-11-20T06:00:00.000Z", listed(false), true],
    ["a board.json that did not parse", null, broken, false],
    ["a broken board of an archived project", "2026-11-20T06:00:00.000Z", broken, true],
  ])("Given %s", (_name, archivedAt, board, expected) => {
    expect(isArchivedBoard({ archivedAt }, board)).toBe(expected);
  });
});

describe("stoppedSupervisors in board.json", () => {
  it("persists user-stopped supervisor run ids in board.json, supports removal, and caps at 100 entries", () => {
    const loaded = parseBoardForLoad(
      JSON.stringify({ ...valid, stoppedSupervisors: { "sup-1": "run-1", "sup-2": "" } }),
    );
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.board.stoppedSupervisors).toEqual({ "sup-1": "run-1", "sup-2": "" });
    expect(stoppedSupervisorsMap(loaded.board).get("sup-1")).toBe("run-1");

    expect(withStoppedSupervisor(loaded.board, "sup-1", "run-1")).toBe(loaded.board);
    const cleared = withStoppedSupervisor(
      withStoppedSupervisor(loaded.board, "sup-1", null),
      "sup-2",
      null,
    );
    expect(cleared.stoppedSupervisors).toBeUndefined();

    let next = loaded.board;
    for (let i = 0; i < MAX_STOPPED_SUPERVISORS + 5; i += 1) {
      next = withStoppedSupervisor(next, `sup-${i}`, `run-${i}`);
    }
    expect(Object.keys(next.stoppedSupervisors ?? {})).toHaveLength(MAX_STOPPED_SUPERVISORS);
    expect(next.stoppedSupervisors?.[`sup-${MAX_STOPPED_SUPERVISORS + 4}`]).toBe(
      `run-${MAX_STOPPED_SUPERVISORS + 4}`,
    );
  });
});
