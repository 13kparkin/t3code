// Copied from apps/web/src/components/settings/scheduledTasksSettings.logic.ts (taskToDraft,
// scheduleFromDraft, scheduleLabel, toDateTimeLocalValue) and the relative label in
// ScheduledTasksSettings.tsx, without webhooks, threads or i18n. Keep the schedule rules in step.
import { scheduleTimeZoneLabel } from "@t3tools/client-runtime/scheduled-task-time-zone";
import {
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  type ScheduledTask,
  type ScheduledTaskSchedule,
  type ScheduledTaskUpsertSchedule,
} from "@t3tools/contracts/scheduledTask";

/** The schedules the board edits. It lists webhook tasks and leaves editing them to T3. */
export type ScheduleMode = "fixed" | "interval" | "once";

export interface AutomationDraft {
  readonly title: string;
  readonly prompt: string;
  readonly scheduleMode: ScheduleMode;
  readonly intervalMinutes: string;
  readonly timeOfDay: string;
  /** 0 is Sunday. Empty or all seven means every day. */
  readonly weekdays: ReadonlySet<number>;
  /** A `datetime-local` value in the browser's zone, such as 2026-11-02T15:00. */
  readonly runAt: string;
  /** The stored ISO run time, sent back unchanged when the field was not edited. */
  readonly savedRunAt: string;
}

export const EMPTY_DRAFT: AutomationDraft = {
  title: "",
  prompt: "",
  scheduleMode: "fixed",
  intervalMinutes: "60",
  timeOfDay: "09:00",
  weekdays: new Set([1]),
  runAt: "",
  savedRunAt: "",
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export const weekdayLabel = (day: number) => WEEKDAYS[day] ?? "";

function toDateTimeLocalValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Null for a webhook task, which the board does not edit. */
export function taskToDraft(task: ScheduledTask): AutomationDraft | null {
  const { schedule } = task;
  if (schedule.type === "webhook") return null;
  return {
    title: task.title,
    prompt: task.prompt,
    scheduleMode: schedule.type === "fixed_time" ? "fixed" : schedule.type,
    intervalMinutes:
      schedule.type === "interval" ? String(Math.max(1, schedule.everyMs / 60_000)) : "60",
    // A time input shows nothing for an unpadded hour such as 9:05, which agents may save.
    timeOfDay: schedule.type === "fixed_time" ? schedule.timeOfDay.padStart(5, "0") : "09:00",
    weekdays:
      schedule.type === "fixed_time" && schedule.weekdays && schedule.weekdays.length > 0
        ? new Set(schedule.weekdays)
        : new Set([0, 1, 2, 3, 4, 5, 6]),
    runAt: schedule.type === "once" ? toDateTimeLocalValue(new Date(schedule.runAt)) : "",
    savedRunAt: schedule.type === "once" ? schedule.runAt : "",
  };
}

const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Converts `"YYYY-MM-DD HH:MM"` (or ISO-like `"YYYY-MM-DDTHH:MM"`) into the draft's `runAt` format. */
export function runAtFromText(text: string): string {
  const trimmed = text.trim();
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/.exec(trimmed);
  return match ? `${match[1]}T${match[2]}` : "";
}

/** Formats a draft's `runAt` value for plain text entry (`"YYYY-MM-DD HH:MM"`). */
export const runAtText = (draft: Pick<AutomationDraft, "runAt">): string =>
  draft.runAt.replace("T", " ");

export function scheduleFromDraft(
  draft: AutomationDraft,
): ScheduledTaskUpsertSchedule | { readonly problem: string } {
  if (!draft.title.trim() || !draft.prompt.trim()) return { problem: "Add a name and a prompt." };
  if (draft.scheduleMode === "once") {
    const runAt = new Date(draft.runAt);
    if (Number.isNaN(runAt.getTime())) return { problem: "Pick a date and time." };
    // A time skipped by a daylight saving change parses to a different clock time.
    if (toDateTimeLocalValue(runAt) !== draft.runAt)
      return { problem: "That time does not exist in your time zone." };
    const saved = draft.savedRunAt ? new Date(draft.savedRunAt) : null;
    if (saved !== null && toDateTimeLocalValue(saved) === draft.runAt)
      return { type: "once", runAt: draft.savedRunAt };
    // In an hour that repeats when clocks go back, keep the saved time's offset.
    const withSavedOffset =
      saved === null
        ? null
        : new Date(Date.parse(`${draft.runAt}Z`) + saved.getTimezoneOffset() * 60_000);
    return {
      type: "once",
      runAt:
        withSavedOffset !== null && toDateTimeLocalValue(withSavedOffset) === draft.runAt
          ? withSavedOffset.toISOString()
          : runAt.toISOString(),
    };
  }
  if (draft.scheduleMode === "interval") {
    const everyMs = Math.round(Number(draft.intervalMinutes) * 60_000);
    if (!Number.isSafeInteger(everyMs) || everyMs < MIN_SCHEDULED_TASK_INTERVAL_MS)
      return { problem: "Enter an interval of at least one minute." };
    return { type: "interval", everyMs };
  }
  if (!TIME_OF_DAY.test(draft.timeOfDay)) return { problem: "Pick a time." };
  const everyDay = draft.weekdays.size === 0 || draft.weekdays.size === 7;
  return {
    type: "fixed_time",
    timeOfDay: draft.timeOfDay,
    ...(everyDay ? {} : { weekdays: [...draft.weekdays].toSorted() }),
  };
}

export function scheduleLabel(
  schedule: ScheduledTaskSchedule,
  timeZone?: string,
  runAt?: string | null,
): string {
  if (schedule.type === "webhook") return "On webhook";
  if (schedule.type === "once") return `Once, ${new Date(schedule.runAt).toLocaleString()}`;
  if (schedule.type === "interval") {
    const minutes = schedule.everyMs / 60_000;
    return Number.isInteger(minutes)
      ? `Every ${minutes} min`
      : `Every ${Math.round(schedule.everyMs / 1000)} sec`;
  }
  const weekdays = [...new Set(schedule.weekdays ?? [])]
    .filter((day) => day >= 0 && day <= 6)
    .toSorted((a, b) => a - b);
  const zone = scheduleTimeZoneLabel(timeZone, runAt);
  const at = zone === undefined ? schedule.timeOfDay : `${schedule.timeOfDay} ${zone}`;
  if (weekdays.length === 0 || weekdays.length === 7) return `Daily at ${at}`;
  if (weekdays.length === 5 && weekdays.every((day) => day >= 1 && day <= 5))
    return `Weekdays at ${at}`;
  return `${weekdays.map(weekdayLabel).join(", ")} at ${at}`;
}

/** "in 3d" or "in 5m", or the local time once it has passed. */
function relativeLabel(value: string, nowMs: number): string {
  const diffMs = new Date(value).getTime() - nowMs;
  if (diffMs <= 0) return new Date(value).toLocaleString();
  const minutes = Math.ceil(diffMs / 60_000);
  if (minutes < 2) return "in under a minute";
  if (minutes < 60) return `in ${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `in ${hours}h`;
  return `in ${Math.round(hours / 24)}d`;
}

export function nextRunText(task: ScheduledTask, nowMs: number): string {
  if (task.blockedByPolicy !== undefined) return task.blockedByPolicy;
  if (!task.enabled) return "Paused";
  if (task.schedule.type === "webhook") return "Listening";
  return task.nextRunAt ? `Next run ${relativeLabel(task.nextRunAt, nowMs)}` : "Not scheduled";
}
