import { describe, expect, it } from "vite-plus/test";

import type { CloudRun } from "./cloudRun";
import { movedBranches, movedMessage, parseHeads, withMoves } from "./cloudWatch";

const A = "a".repeat(40);
const B = "b".repeat(40);
const LAB = "run/acme-app/acme/T-1/T-1-task-1";
const OTHER = "run/acme-app/acme/T-2/T-2-task-1";

describe("watching lab branches", () => {
  it("Given ls-remote output, when parsed, then each branch maps to its head and other lines are ignored", () => {
    expect([...parseHeads(`${A}\trefs/heads/${LAB}\n${B}\trefs/tags/v1\nwarning: x\n`)]).toEqual([
      [LAB, A],
    ]);
  });

  it.each([
    ["a branch seen for the first time is a baseline, not a move", [], [[LAB, A]], []],
    ["the same head is no move", [[LAB, A]], [[LAB, A]], []],
    ["a new head is a move", [[LAB, A]], [[LAB, B]], [LAB]],
    ["a deleted branch is no move", [[LAB, A]], [], []],
    [
      "only the branch that changed moves",
      [
        [LAB, A],
        [OTHER, A],
      ],
      [
        [LAB, A],
        [OTHER, B],
      ],
      [OTHER],
    ],
  ] as const)("Given %s", (_case, before, after, moved) => {
    expect(movedBranches(new Map(before), new Map(after))).toEqual(moved);
  });
});

describe("a run's last activity", () => {
  const running: CloudRun = {
    id: "T-1-task-1",
    ticket: "T-1",
    role: "task",
    lab: LAB,
    state: "running",
    session: "cse_1",
    startedAt: "2026-12-10T10:00:00Z",
    checkedAt: "2026-12-10T10:00:00Z",
    activeAt: "2026-12-10T10:05:00Z",
  };

  it.each([
    ["a later move updates it", "2026-12-10T10:30:00Z", "2026-12-10T10:30:00Z"],
    ["an older move leaves the run's own push", "2026-12-10T10:01:00Z", "2026-12-10T10:05:00Z"],
  ])("Given %s", (_case, moved, activeAt) => {
    const [run] = withMoves([running], new Map([[LAB, moved]]));
    expect(run?.state === "running" && run.activeAt).toBe(activeAt);
  });

  it("Given a move on another run's branch, then the run is unchanged", () => {
    expect(withMoves([running], new Map([[OTHER, "2026-12-10T10:30:00Z"]]))).toEqual([running]);
  });

  it("Given moved runs, when the orchestrator is told, then each is named by ticket and id", () => {
    expect(movedMessage([running])).toBe("Cloud runs moved: T-1/T-1-task-1.");
  });
});
