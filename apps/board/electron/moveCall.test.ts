import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { moveCallFiles } from "./moveCall";
import { createLinuxHost, type ProcessRunner } from "./wslEngine";

const runner: ProcessRunner = {
  run: async (_command, _args, options) => {
    const result = NodeChildProcess.spawnSync("sh", ["-s"], {
      input: options.stdin ?? "",
      encoding: "utf8",
    });
    return { exitCode: result.status, stdout: result.stdout, stderr: result.stderr };
  },
  start: () => {
    throw new Error("unused");
  },
};
const host = createLinuxHost({ platform: "linux", distro: null, runner });

const CALL = "c0ffee00-1111-2222-3333-444455556666";
type Tree = Readonly<Record<string, string>>;

const BOARDS = {
  ".agentboard/a/board.json": '{\n  "id": "board-a"\n}\n',
  ".agentboard/b/board.json": '{\n  "id": "board-b"\n}\n',
} satisfies Tree;

function read(root: string): Record<string, string> {
  const files = NodeFS.readdirSync(root, { recursive: true, encoding: "utf8" });
  return Object.fromEntries(
    files
      .filter((path) => NodeFS.statSync(NodePath.join(root, path)).isFile())
      .filter((path) => !path.endsWith("board.json"))
      .toSorted()
      .map((path) => [path, NodeFS.readFileSync(NodePath.join(root, path), "utf8")]),
  );
}

async function moveIn(tree: Tree, runs: number, input: { fromBoardId?: string } = {}) {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "board-move-"));
  try {
    for (const [path, contents] of Object.entries({ ...BOARDS, ...tree })) {
      NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, path)), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(root, path), contents);
    }
    const answers: string[] = [];
    for (let run = 0; run < runs; run += 1) {
      answers.push(
        await moveCallFiles(host, {
          root,
          from: "a",
          to: "b",
          callId: CALL,
          moveId: "m1",
          fromBoardId: input.fromBoardId ?? "board-a",
        }),
      );
    }
    return { answers, files: read(root) };
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
}

const src = `.agentboard/a/artifacts/calls/${CALL}`;
const dst = `.agentboard/b/artifacts/calls/${CALL}`;

describe("the main-process call folder move", () => {
  it("Given a transcript and notes, when it moves twice, then the folder is renamed whole with the notes set aside, and the second run changes nothing", async () => {
    expect(
      await moveIn({ [`${src}/transcript.md`]: "t\n", [`${src}/notes.json`]: "{}" }, 2),
    ).toEqual({
      answers: ["moved", "moved"],
      files: { [`${dst}/notes.moved-m1.json`]: "{}", [`${dst}/transcript.md`]: "t\n" },
    });
  });

  it("Given the target already wrote new notes, when the move runs again, then they are kept", async () => {
    expect(
      await moveIn({ [`${dst}/transcript.md`]: "t\n", [`${dst}/notes.json`]: "new" }, 1),
    ).toEqual({
      answers: ["moved"],
      files: { [`${dst}/notes.json`]: "new", [`${dst}/transcript.md`]: "t\n" },
    });
  });

  it("Given a transcript on both boards, then it refuses and changes nothing", async () => {
    const tree = { [`${src}/transcript.md`]: "a\n", [`${dst}/transcript.md`]: "b\n" };
    expect(await moveIn(tree, 1)).toEqual({ answers: ["refused conflict"], files: tree });
  });

  it("Given a source board.json with another board's id, then it refuses and changes nothing", async () => {
    const tree = { [`${src}/transcript.md`]: "a\n" };
    expect(await moveIn(tree, 1, { fromBoardId: "board-x" })).toEqual({
      answers: ["refused boards"],
      files: tree,
    });
  });

  it("Given a target artifacts folder that is a symlink, then it refuses and writes nothing through it", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "board-move-"));
    try {
      for (const [path, contents] of Object.entries({
        ...BOARDS,
        [`${src}/transcript.md`]: "t\n",
      })) {
        NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, path)), { recursive: true });
        NodeFS.writeFileSync(NodePath.join(root, path), contents);
      }
      const outside = NodePath.join(root, "outside");
      NodeFS.mkdirSync(outside);
      NodeFS.symlinkSync(outside, NodePath.join(root, ".agentboard/b/artifacts"));
      expect(
        await moveCallFiles(host, {
          root,
          from: "a",
          to: "b",
          callId: CALL,
          moveId: "m1",
          fromBoardId: "board-a",
        }),
      ).toBe("refused link");
      expect(NodeFS.readdirSync(outside)).toEqual([]);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });

  it("Given a source call folder that is a symlink, then it refuses and renames nothing it points at", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "board-move-"));
    try {
      for (const [path, contents] of Object.entries({
        ...BOARDS,
        "outside/transcript.md": "t\n",
        "outside/notes.json": "{}",
      })) {
        NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, path)), { recursive: true });
        NodeFS.writeFileSync(NodePath.join(root, path), contents);
      }
      NodeFS.mkdirSync(NodePath.join(root, NodePath.dirname(src)), { recursive: true });
      NodeFS.symlinkSync(NodePath.join(root, "outside"), NodePath.join(root, src));
      expect(
        await moveCallFiles(host, {
          root,
          from: "a",
          to: "b",
          callId: CALL,
          moveId: "m1",
          fromBoardId: "board-a",
        }),
      ).toBe("refused link");
      expect(NodeFS.readdirSync(NodePath.join(root, "outside")).toSorted()).toEqual([
        "notes.json",
        "transcript.md",
      ]);
      expect(NodeFS.lstatSync(NodePath.join(root, src)).isSymbolicLink()).toBe(true);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });

  it("Given the target board's calls folder is read-only, then the failure names mv's reason, not its paths", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "board-move-"));
    try {
      for (const [path, contents] of Object.entries({
        ...BOARDS,
        [`${src}/transcript.md`]: "t\n",
      })) {
        NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, path)), { recursive: true });
        NodeFS.writeFileSync(NodePath.join(root, path), contents);
      }
      const calls = NodePath.join(root, ".agentboard/b/artifacts/calls");
      NodeFS.mkdirSync(calls, { recursive: true });
      NodeFS.chmodSync(calls, 0o555);
      await expect(
        moveCallFiles(host, {
          root,
          from: "a",
          to: "b",
          callId: CALL,
          moveId: "m1",
          fromBoardId: "board-a",
        }),
      ).rejects.toThrow("The call's folder did not move: Permission denied.");
      NodeFS.chmodSync(calls, 0o755);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });

  it("Given a target folder holding only a late agent's notes, when the call moves back, then that folder is set aside and the call lands", async () => {
    expect(
      await moveIn({ [`${src}/transcript.md`]: "t\n", [`${dst}/notes.json`]: "late" }, 1),
    ).toEqual({
      answers: ["moved"],
      files: { [`${dst}.stray-m1/notes.json`]: "late", [`${dst}/transcript.md`]: "t\n" },
    });
  });
});
