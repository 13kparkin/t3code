import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import * as Schema from "effect/Schema";

import { ScreenTarget } from "../src/domain/recording";
import { createScreenCopies } from "./screenCopies";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) NodeFS.rmSync(folder, { recursive: true, force: true });
});

const DAY = 24 * 60 * 60_000;
const FIRST = "2026-12-03T10:00:00.000Z";
const NOTES = JSON.stringify({
  callId: "call-1",
  asOf: "2026-12-03T11:00:00Z",
  summary: "Walked through the diagram.",
  decisions: [],
  actions: [],
  ticketNotes: [],
  newWork: [],
});

/** Runs scripts with the real `sh`, and a `wslpath` that hands back the path it gets, as on Linux. */
function setup() {
  const base = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "board copies "));
  folders.push(base);
  const bin = NodePath.join(base, "bin");
  NodeFS.mkdirSync(bin);
  NodeFS.writeFileSync(NodePath.join(bin, "wslpath"), '#!/bin/sh\nprintf %s "$2"\n', {
    mode: 0o755,
  });
  const workspaceRoot = NodePath.join(base, "it's a project");
  NodeFS.mkdirSync(NodePath.join(workspaceRoot, ".agentboard", "main"), { recursive: true });
  let clock = Date.parse(FIRST) + DAY;
  let failShell = false;
  const copies = createScreenCopies({
    file: NodePath.join(base, "screen-copies.json"),
    host: {
      shell: async (script) => {
        if (failShell) return { exitCode: 1, stdout: "", stderr: "WSL is not running" };
        const result = NodeChildProcess.spawnSync("sh", [], {
          input: script,
          encoding: "utf8",
          env: { ...process.env, PATH: `${bin}:${process.env["PATH"] ?? ""}` },
        });
        return { exitCode: result.status, stdout: result.stdout, stderr: result.stderr };
      },
    },
    now: () => new Date(clock),
  });
  const take = (startedAt: string, seconds: ReadonlyArray<number>) => {
    const dir = NodePath.join(base, "recordings", "call-1", startedAt.replaceAll(":", "-"));
    NodeFS.mkdirSync(NodePath.join(dir, "screens"), { recursive: true });
    for (const second of seconds) {
      NodeFS.writeFileSync(
        NodePath.join(dir, "screens", `${String(second).padStart(5, "0")}.webp`),
        `${startedAt} ${second}`,
      );
    }
    return {
      dir,
      startedAt,
      deleteAfter: new Date(Date.parse(startedAt) + 7 * DAY).toISOString(),
    };
  };
  const callDir = (folder = "main") =>
    NodePath.join(workspaceRoot, ".agentboard", folder, "artifacts", "calls", "call-1");
  const screens = (folder = "main") => {
    try {
      return NodeFS.readdirSync(NodePath.join(callDir(folder), ".screens")).toSorted();
    } catch {
      return [];
    }
  };
  return {
    copies,
    take,
    workspaceRoot,
    callDir,
    screens,
    advance: (ms: number) => {
      clock += ms;
    },
    failShell: (fail: boolean) => {
      failShell = fail;
    },
  };
}

describe("screenshot copies in the board folder", () => {
  it("copies every take's screenshots beside the transcript, named by their second in the call", async () => {
    const rig = setup();
    const shots = await rig.copies.place(
      { callId: "call-1", workspaceRoot: rig.workspaceRoot, folder: "main" },
      () => [rig.take(FIRST, [1, 36]), rig.take("2026-12-03T10:30:00.500Z", [4])],
    );
    expect(shots).toEqual([
      { start: 1_000, file: ".screens/00001.webp" },
      { start: 36_000, file: ".screens/00036.webp" },
      { start: 1_804_500, file: ".screens/01804.webp" },
    ]);
    expect(rig.screens()).toEqual(["00001.webp", "00036.webp", "01804.webp"]);
    expect(
      NodeFS.readFileSync(NodePath.join(rig.callDir(), ".screens", "01804.webp"), "utf8"),
    ).toBe("2026-12-03T10:30:00.500Z 4");
    expect(rig.copies.list()).toEqual(["call-1"]);
  });

  it("places nothing and records nothing for a call without screenshots", async () => {
    const rig = setup();
    const target = { callId: "call-1", workspaceRoot: rig.workspaceRoot, folder: "main" };
    const audioOnly = [rig.take(FIRST, [])];
    expect(rig.copies.hasShots(audioOnly)).toBe(false);
    expect(await rig.copies.place(target, () => audioOnly)).toEqual([]);
    expect(rig.copies.list()).toEqual([]);
  });

  it("rejects a board folder that does not exist, and copies nothing", async () => {
    const rig = setup();
    await expect(
      rig.copies.place(
        { callId: "call-1", workspaceRoot: rig.workspaceRoot, folder: "gone" },
        () => [rig.take(FIRST, [1])],
      ),
    ).rejects.toThrow();
    expect(rig.screens("gone")).toEqual([]);
  });

  it("refuses a target whose path could leave the project", () => {
    const valid = Schema.is(ScreenTarget);
    expect(valid({ callId: "call-1", workspaceRoot: "/home/user/acme", folder: "main" })).toBe(
      true,
    );
    expect(valid({ callId: "call-1", workspaceRoot: "/home/user/acme", folder: ".." })).toBe(false);
    expect(valid({ callId: "call-1", workspaceRoot: "/home/user/../etc", folder: "main" })).toBe(
      false,
    );
    expect(valid({ callId: "call-1", workspaceRoot: "relative", folder: "main" })).toBe(false);
  });

  it("keeps the record of a failed copy, so the sweep still removes what got there", async () => {
    const rig = setup();
    rig.failShell(true);
    await expect(
      rig.copies.place(
        { callId: "call-1", workspaceRoot: rig.workspaceRoot, folder: "main" },
        () => [rig.take(FIRST, [1])],
      ),
    ).rejects.toThrow("WSL is not running");
    expect(rig.copies.list()).toEqual(["call-1"]);
  });

  it("removes the copy once the call's notes.json parses, and keeps it while the notes are bad", async () => {
    const rig = setup();
    await rig.copies.place(
      { callId: "call-1", workspaceRoot: rig.workspaceRoot, folder: "main" },
      () => [rig.take(FIRST, [1])],
    );
    NodeFS.writeFileSync(NodePath.join(rig.callDir(), "notes.json"), '{"callId":"call-1"}');
    expect(await rig.copies.settle(["call-1"])).toBe(false);
    expect(rig.screens()).toEqual(["00001.webp"]);

    NodeFS.writeFileSync(NodePath.join(rig.callDir(), "notes.json"), NOTES);
    expect(await rig.copies.settle(["call-1"])).toBe(true);
    expect(rig.screens()).toEqual([]);
    expect(rig.copies.list()).toEqual([]);
  });

  it("removes a copy at 7 days with bad notes, and keeps the record while WSL is down", async () => {
    const rig = setup();
    await rig.copies.place(
      { callId: "call-1", workspaceRoot: rig.workspaceRoot, folder: "main" },
      () => [rig.take(FIRST, [1])],
    );
    await rig.copies.settle(rig.copies.list());
    expect(rig.screens()).toEqual(["00001.webp"]);

    rig.advance(7 * DAY);
    rig.failShell(true);
    await rig.copies.settle(rig.copies.list());
    expect(rig.copies.list()).toEqual(["call-1"]);

    rig.failShell(false);
    await rig.copies.settle(rig.copies.list());
    expect(rig.screens()).toEqual([]);
    expect(rig.copies.list()).toEqual([]);
  });

  it("removes a project call's copy only once notes in the router's shape parse", async () => {
    const rig = setup();
    NodeFS.mkdirSync(NodePath.join(rig.workspaceRoot, ".agentboard", "_project"));
    const target = { callId: "call-1", workspaceRoot: rig.workspaceRoot, folder: "_project" };
    await rig.copies.place(target, () => [rig.take(FIRST, [1])]);
    const notes = NodePath.join(rig.callDir("_project"), "notes.json");
    const boardShaped = {
      ...JSON.parse(NOTES),
      ticketNotes: [{ ticket: "T-1", text: "Ship it." }],
    };
    NodeFS.writeFileSync(notes, JSON.stringify(boardShaped));
    await rig.copies.settle(["call-1"]);
    expect(rig.screens("_project")).toEqual(["00001.webp"]);

    NodeFS.writeFileSync(
      notes,
      JSON.stringify({
        ...boardShaped,
        ticketNotes: [{ board: "main", ...boardShaped.ticketNotes[0] }],
      }),
    );
    await rig.copies.settle(["call-1"]);
    expect(rig.screens("_project")).toEqual([]);
  });

  it("removes the copy on Delete", async () => {
    const rig = setup();
    await rig.copies.place(
      { callId: "call-1", workspaceRoot: rig.workspaceRoot, folder: "main" },
      () => [rig.take(FIRST, [1])],
    );
    expect(await rig.copies.remove("call-1")).toBe(true);
    expect(rig.screens()).toEqual([]);
    expect(rig.copies.list()).toEqual([]);
  });

  it("finds a copy whose call moved to another board, once its notes parse and at 7 days", async () => {
    const rig = setup();
    const target = { callId: "call-1", workspaceRoot: rig.workspaceRoot, folder: "main" };
    const move = () => {
      NodeFS.mkdirSync(NodePath.dirname(rig.callDir("other")), { recursive: true });
      NodeFS.renameSync(rig.callDir("main"), rig.callDir("other"));
    };

    await rig.copies.place(target, () => [rig.take(FIRST, [1])]);
    move();
    NodeFS.writeFileSync(NodePath.join(rig.callDir("other"), "notes.json"), NOTES);
    expect(await rig.copies.settle(["call-1"])).toBe(true);
    expect(rig.screens("other")).toEqual([]);

    await rig.copies.place(target, () => [rig.take(FIRST, [1])]);
    NodeFS.rmSync(rig.callDir("other"), { recursive: true });
    move();
    rig.advance(7 * DAY);
    expect(await rig.copies.settle(["call-1"])).toBe(true);
    expect(rig.screens("other")).toEqual([]);
    expect(rig.copies.list()).toEqual([]);
  });

  it("never follows a call folder that is a symlink", async () => {
    const rig = setup();
    await rig.copies.place(
      { callId: "call-1", workspaceRoot: rig.workspaceRoot, folder: "main" },
      () => [rig.take(FIRST, [1])],
    );
    const outside = NodePath.join(NodePath.dirname(rig.workspaceRoot), "outside");
    NodeFS.renameSync(rig.callDir("main"), outside);
    NodeFS.mkdirSync(NodePath.dirname(rig.callDir("other")), { recursive: true });
    NodeFS.symlinkSync(outside, rig.callDir("other"));
    expect(await rig.copies.remove("call-1")).toBe(true);
    expect(NodeFS.readdirSync(NodePath.join(outside, ".screens"))).toEqual(["00001.webp"]);
  });
});
