import { describe, expect, it } from "vite-plus/test";

import type { CloudRun } from "./cloudRun";
import {
  movedBranches,
  movedMessage,
  newlyUnknown,
  parseHeads,
  unknownMessage,
  withMoves,
} from "./cloudWatch";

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

describe("telling the orchestrator a run went Unknown", () => {
  const minute = (m: number) => new Date(Date.UTC(2026, 11, 10, 10, m)).toISOString();
  const base = {
    id: "T-1-task-1",
    ticket: "T-1",
    role: "task",
    lab: LAB,
    startedAt: minute(0),
    checkedAt: minute(0),
  };
  const running: CloudRun = { ...base, state: "running", session: "cse_1", activeAt: minute(0) };
  const starting: CloudRun = { ...base, state: "starting" };

  /** One look by the watcher: the minute, the orchestrator's last check, a move on the lab branch, and whether it sends. */
  interface Look {
    readonly now: number;
    readonly checked?: number;
    readonly moved?: number;
    readonly sends: boolean;
  }

  it.each<[string, CloudRun, ReadonlyArray<Look>]>([
    ["25 quiet minutes are not yet Unknown", running, [{ now: 25, sends: false }]],
    ["a run quiet for over 25 minutes is sent", running, [{ now: 26, sends: true }]],
    [
      "a sent run with no new activity is not sent again, even after the orchestrator checks it",
      running,
      [
        { now: 26, sends: true },
        { now: 27, sends: false },
        { now: 60, checked: 28, sends: false },
      ],
    ],
    [
      "a sent run that moves and goes quiet again is sent once more",
      running,
      [
        { now: 26, sends: true },
        { now: 31, moved: 30, sends: false },
        { now: 56, moved: 30, sends: true },
        { now: 57, moved: 30, sends: false },
      ],
    ],
    [
      "a run that dates its last commit in the future is sent by what the app saw",
      { ...running, activeAt: "2099-01-01T00:00:00Z" },
      [
        { now: 26, sends: true },
        { now: 31, moved: 30, sends: false },
        { now: 56, moved: 30, sends: true },
      ],
    ],
    [
      "a starting run whose first push lands late is not sent until it goes quiet again",
      starting,
      [
        { now: 26, moved: 26, sends: false },
        { now: 52, moved: 26, sends: true },
      ],
    ],
    [
      "a run still starting is sent once",
      starting,
      [
        { now: 26, sends: true },
        { now: 60, checked: 28, sends: false },
      ],
    ],
  ])("Given %s", (_case, run, looks) => {
    let reported: ReadonlyMap<string, number> = new Map();
    const sent = looks.map(({ now, checked = 0, moved }) => {
      const look = newlyUnknown(
        [{ ...run, checkedAt: minute(checked) }],
        new Map(moved === undefined ? [] : [[LAB, minute(moved)]]),
        reported,
        Date.parse(minute(now)),
      );
      reported = look.reported;
      return look.unknown.length === 1;
    });
    expect(sent).toEqual(looks.map((look) => look.sends));
  });

  it("Given two boards whose runs share an id, then each is sent once", () => {
    const runs = [running, { ...running, lab: OTHER }];
    const first = newlyUnknown(runs, new Map(), new Map(), Date.parse(minute(26)));
    expect(first.unknown).toEqual(runs);
    const second = newlyUnknown(runs, new Map(), first.reported, Date.parse(minute(27)));
    expect(second.unknown).toEqual([]);
  });

  it("Given Unknown runs, when the orchestrator is told, then each is named by ticket and id", () => {
    expect(unknownMessage([running])).toBe("Cloud runs unknown: T-1/T-1-task-1.");
  });
});
