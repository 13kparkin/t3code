import {
  type Board,
  normalizeAntigravityProject,
  withAntigravityProject,
} from "@agent-board/app/domain/board";
import {
  applyBoardSettingChange,
  isApprovableOnMobile,
  parseRawSettingWrite,
} from "@agent-board/app/domain/settingChange";
import {
  resolveRoles,
  roleContext,
  roleTargetProblem,
  rolesWithDescriptions,
} from "@agent-board/app/orchestrator/boardRoles";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ServerProvider } from "@t3tools/contracts/server";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { serializePerBoard } from "../../board/boardWrites";
import { missingRoleDefaultsWarning } from "./roleWriteRules";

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

const decodeProvider = Schema.decodeUnknownSync(ServerProvider);

describe("mobile roleContext with a run that hit its usage limit", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the Antigravity Claude pool as out of usage and leaves Gemini runnable", () => {
    const nowMs = Date.parse("2026-12-27T12:00:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(nowMs);
    const antigravity = decodeProvider({
      instanceId: "antigravity",
      driver: "antigravity",
      displayName: "Antigravity",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: new Date(nowMs).toISOString(),
      models: ["claude-opus-5-6", "gemini-4-neon"].map((slug) => ({
        slug,
        name: slug,
        isCustom: false,
        capabilities: {},
      })),
    });
    const failedAt = DateTime.makeUnsafe(nowMs - 60_000);
    const context = roleContext(
      [antigravity],
      [
        {
          id: ThreadId.make("t-reviewer"),
          modelSelection: {
            instanceId: ProviderInstanceId.make("board-agents-antigravity"),
            model: "claude-opus-5-6",
          },
          status: "failed",
          lastErrorClass: "usage_limit",
          usageLimitResetAt: new Date(nowMs + 2 * 60 * 60_000).toISOString(),
          latestRunCompletedAt: failedAt,
          updatedAt: failedAt,
          archivedAt: null,
        },
      ],
      null,
    );
    const noteFor = (model: string) =>
      resolveRoles(
        rolesWithDescriptions(new Map()),
        { board: { reviewer: { instanceId: "antigravity", model } } },
        context,
      ).find((role) => role.name === "reviewer")?.note;
    expect(noteFor("claude-opus-5-6")).toContain("Antigravity usage has run out, resets in");
    expect(noteFor("gemini-4-neon")).toBeNull();
  });
});

describe("mobile antigravityProject save and Tier 2 mutation rules", () => {
  const baseBoard: Board = {
    id: "b-1",
    slug: "b",
    name: "Board",
    projectId: "p-1",
    orchestratorThreadId: "t-1",
    createdAt: "2026-12-19T12:00:00Z",
    archived: false,
    builderCap: 2,
  };

  it("sets and clears antigravityProject via applyBoardSettingChange without writing null", () => {
    const afterSet = applyBoardSettingChange(baseBoard, {
      scope: "board",
      key: "antigravityProject",
      value: "My Project",
    });
    expect(afterSet.antigravityProject).toBe("My Project");

    const afterClear = applyBoardSettingChange(afterSet, {
      scope: "board",
      key: "antigravityProject",
      value: null,
    });
    expect("antigravityProject" in afterClear).toBe(false);
  });

  it("normalizes, validates, sets, and clears antigravityProject", () => {
    expect(Result.isFailure(normalizeAntigravityProject("a..b"))).toBe(true);
    expect(Result.isFailure(normalizeAntigravityProject("-bad"))).toBe(true);
    expect(normalizeAntigravityProject("  13kparkin/t3code  ")).toEqual(
      Result.succeed("13kparkin/t3code"),
    );
    expect(normalizeAntigravityProject("   ")).toEqual(Result.succeed(null));

    const saved = withAntigravityProject(baseBoard, "13kparkin/t3code");
    expect(saved.antigravityProject).toBe("13kparkin/t3code");
    const cleared = withAntigravityProject(saved, null);
    expect("antigravityProject" in cleared).toBe(false);
  });

  it("normalizes Off reviewTemplate and distinguishes mobile-approvable board/engine keys from desktop-local keys", () => {
    const afterOff = applyBoardSettingChange(baseBoard, {
      scope: "board",
      key: "reviewTemplate",
      value: "Off",
    });
    expect(afterOff.reviewTemplate).toBe("off");
    expect(
      isApprovableOnMobile(
        parseRawSettingWrite({ scope: "project", key: "storageCleanup", value: { mode: "off" } }),
      ),
    ).toBe(true);
    expect(
      isApprovableOnMobile(
        parseRawSettingWrite({
          scope: "app",
          key: "reviewTemplateDelete",
          value: { name: "Lean" },
        }),
      ),
    ).toBe(false);
    expect(
      isApprovableOnMobile(
        parseRawSettingWrite({ scope: "board", key: "reviewTemplate", value: "TeamCustom" }),
        ["TeamCustom"],
      ),
    ).toBe(true);
    expect(
      isApprovableOnMobile(
        parseRawSettingWrite({ scope: "board", key: "reviewTemplate", value: "UnsyncedCustom" }),
        ["TeamCustom"],
      ),
    ).toBe(false);
  });
});
