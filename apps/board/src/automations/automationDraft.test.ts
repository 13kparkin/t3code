import { ProjectId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { describe, expect, it } from "vite-plus/test";

import {
  EMPTY_DRAFT,
  nextRunText,
  runAtFromText,
  runAtText,
  scheduleFromDraft,
  scheduleLabel,
  taskToDraft,
} from "./automationDraft";

const weeklySync: ScheduledTask = {
  id: ScheduledTaskId.make("scheduled-task:sync"),
  title: "Weekly upstream T3 sync",
  prompt: "Sync upstream",
  enabled: true,
  schedule: { type: "fixed_time", timeOfDay: "9:00", weekdays: [1] },
  projectId: ProjectId.make("project"),
  threadId: null,
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-5-5" },
  runtimeMode: "full-access",
  interactionMode: "default",
  sendMode: "queue",
  createdBy: "agent",
  creationSource: "mcp",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  nextRunAt: "2026-11-30T09:00:00.000Z",
  lastRunAt: null,
  lastRunStatus: "never",
  lastRunError: null,
  runCount: 0,
};

describe("automation drafts", () => {
  it("saves an untouched weekly task back as the schedule it loaded, with the hour padded", () => {
    const draft = taskToDraft(weeklySync);
    expect(draft === null ? null : scheduleFromDraft(draft)).toEqual({
      type: "fixed_time",
      timeOfDay: "09:00",
      weekdays: [1],
    });
  });

  it("drops the weekday list when every day or no day is picked", () => {
    expect(
      scheduleFromDraft({ ...EMPTY_DRAFT, title: "t", prompt: "p", weekdays: new Set() }),
    ).toEqual({
      type: "fixed_time",
      timeOfDay: "09:00",
    });
    expect(
      scheduleFromDraft({
        ...EMPTY_DRAFT,
        title: "t",
        prompt: "p",
        weekdays: new Set([0, 1, 2, 3, 4, 5, 6]),
      }),
    ).toEqual({ type: "fixed_time", timeOfDay: "09:00" });
  });

  it("keeps a once task's stored instant when its field was not edited", () => {
    const runAt = "2026-12-01T17:30:00.000Z";
    const draft = taskToDraft({ ...weeklySync, schedule: { type: "once", runAt } });
    expect(draft === null ? null : scheduleFromDraft(draft)).toEqual({ type: "once", runAt });
  });

  it("refuses what the engine would reject", () => {
    const base = { ...EMPTY_DRAFT, title: "t", prompt: "p" };
    expect(scheduleFromDraft({ ...base, title: " " })).toEqual({
      problem: "Add a name and a prompt.",
    });
    expect(scheduleFromDraft({ ...base, scheduleMode: "interval", intervalMinutes: "" })).toEqual({
      problem: "Enter an interval of at least one minute.",
    });
    expect(scheduleFromDraft({ ...base, scheduleMode: "once", runAt: "" })).toEqual({
      problem: "Pick a date and time.",
    });
    expect(scheduleFromDraft({ ...base, timeOfDay: "25:99" })).toEqual({
      problem: "Pick a time.",
    });
    expect(scheduleFromDraft({ ...base, timeOfDay: "24:00" })).toEqual({
      problem: "Pick a time.",
    });
    expect(scheduleFromDraft({ ...base, timeOfDay: "9:05" })).toEqual({
      problem: "Pick a time.",
    });
    expect(scheduleFromDraft({ ...base, timeOfDay: "12:60" })).toEqual({
      problem: "Pick a time.",
    });
    expect(
      scheduleFromDraft({
        ...base,
        scheduleMode: "once",
        runAt: runAtFromText("2026-02-30 10:00"),
      }),
    ).toEqual({ problem: "That time does not exist in your time zone." });
    expect(runAtText({ runAt: runAtFromText("2026-12-01 07:30") })).toBe("2026-12-01 07:30");
  });

  it("leaves webhook tasks to T3", () => {
    expect(
      taskToDraft({ ...weeklySync, schedule: { type: "webhook", signature: null } }),
    ).toBeNull();
  });

  it("labels the schedule and the next run", () => {
    expect(scheduleLabel(weeklySync.schedule, "UTC")).toBe("Mon at 9:00 UTC");
    expect(nextRunText(weeklySync, Date.parse("2026-11-27T09:00:00.000Z"))).toBe("Next run in 3d");
    expect(nextRunText({ ...weeklySync, enabled: false }, 0)).toBe("Paused");
  });
});
