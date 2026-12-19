import { roleTargetProblem } from "@agent-board/app/orchestrator/boardRoles";
import { describe, expect, it } from "vite-plus/test";

import { missingRoleDefaultsWarning, serializePerBoard } from "./roleWriteRules";

describe("serializePerBoard", () => {
  it("runs queued writes for the same board in FIFO order without dropping any job", async () => {
    const order: Array<string> = [];
    let releaseFirst = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const first = serializePerBoard("board-a", async () => {
      order.push("start-1");
      await gate;
      order.push("end-1");
    });
    const second = serializePerBoard("board-a", async () => {
      order.push("run-2");
    });
    const third = serializePerBoard("board-a", async () => {
      order.push("run-3");
    });
    releaseFirst();
    await Promise.all([first, second, third]);
    expect(order).toEqual(["start-1", "end-1", "run-2", "run-3"]);
  });
});

describe("missingRoleDefaultsWarning", () => {
  it("warns when board.json has no desktop roleDefaults copy", () => {
    expect(missingRoleDefaultsWarning({})).not.toBeNull();
    expect(missingRoleDefaultsWarning({ roleDefaults: {} })).toBeNull();
  });
});

describe("mobile roleTargetProblem with usageOut (AC9)", () => {
  it("allows saving a role target on mobile even when usageOut is active", () => {
    const problem = roleTargetProblem(
      "reviewer",
      { instanceId: "antigravity", model: "gemini-4-neon", effort: "high" },
      {
        instances: [
          {
            instanceId: "antigravity",
            name: "Antigravity",
            signIn: "signed-in",
            unavailable: null,
            offered: ["gemini-4-neon"],
            models: [
              {
                slug: "gemini-4-neon",
                effort: { id: "thought_level", choices: [{ id: "high" }] },
                usageOut: { resetsAt: "2026-12-20T00:00:00Z" },
              },
            ],
          },
        ],
        drivers: { antigravity: "antigravity" },
        boardInstanceId: "antigravity",
        nowMs: Date.parse("2026-12-19T12:00:00Z"),
      },
    );
    expect(problem).toBeNull();
  });
});
