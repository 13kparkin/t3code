import { describe, expect, it } from "vite-plus/test";

import { MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";

import { NO_PICK } from "../providers/providers";
import {
  type ActiveQueuedEdit,
  cancelTarget,
  editTarget,
  isNotQueuedError,
  isQueuedRunPresent,
  QUEUED_EDIT_LEFT_NOTICE,
  queuedEditSubmitText,
  queueRows,
  reconcileQueuedEditLeave,
  shouldLeaveOnSaveFailure,
  shouldLeaveQueuedEdit,
} from "./queue";
import type { ChatItem, PendingSend } from "./timeline";

const item = (
  messageId: string,
  text: string,
  delivery: "queued" | "steering" | "delivered",
): ChatItem => ({
  kind: "user",
  id: `i-${messageId}`,
  messageId,
  text,
  textOmitted: false,
  delivery,
});

const send = (
  messageId: string,
  state: PendingSend["state"] = { kind: "sending" },
): PendingSend => ({
  threadId: "t1",
  messageId: MessageId.make(messageId),
  text: `send ${messageId}`,
  files: [],
  fresh: false,
  shown: NO_PICK,
  overridden: false,
  state,
});

const source = (items: ReadonlyArray<ChatItem>) => ({ runs: [], messages: [], items });

describe("the messages waiting above the input", () => {
  it("Given a queued run the thread has no item for yet, a steering message, a delivered one and unechoed sends, when rows are read, then each waiting one has its delivery and run id and a queued send is not listed twice", () => {
    const rows = queueRows(
      source([item("m2", "now", "steering"), item("m3", "done", "delivered")]),
      [{ messageId: "m1", text: "later", runId: RunId.make("run-1") }],
      [send("m1"), send("m4"), send("m5", { kind: "failed", error: "Offline" })],
      true,
    );
    expect(rows).toEqual([
      { key: "m1", messageId: "m1", text: "later", delivery: "queued", runId: RunId.make("run-1") },
      { key: "m2", messageId: "m2", text: "now", delivery: "steering", runId: null },
      { key: "m4", messageId: "m4", text: "send m4", delivery: "sending", runId: null },
    ]);
  });

  it("Given a steering message and no live turn, when rows are read, then it is not listed", () => {
    expect(queueRows(source([item("m2", "now", "steering")]), [], [], false)).toEqual([]);
  });

  it.each([
    [
      { key: "a", messageId: "a", text: "", delivery: "queued", runId: RunId.make("run-1") },
      { kind: "run", runId: RunId.make("run-1") },
    ],
    [{ key: "a", messageId: "a", text: "", delivery: "sending", runId: null }, { kind: "local" }],
    [{ key: "a", messageId: "a", text: "", delivery: "steering", runId: null }, null],
  ] as const)("Given row %o, when deleting it, then the target is %o", (row, target) => {
    expect(cancelTarget(row)).toEqual(target);
  });

  it.each([
    [
      { key: "a", messageId: "a", text: "first", delivery: "queued", runId: RunId.make("run-1") },
      { runId: RunId.make("run-1"), text: "first" },
    ],
    [
      {
        key: "g",
        messageId: "g",
        text: "guest",
        delivery: "queued",
        runId: RunId.make("run-g"),
        editable: false,
      },
      null,
    ],
    [{ key: "a", messageId: "a", text: "sending", delivery: "sending", runId: null }, null],
    [{ key: "a", messageId: "a", text: "steering", delivery: "steering", runId: null }, null],
  ] as const)("Given row %o, when editing it, then the target is %o", (row, target) => {
    expect(editTarget(row)).toEqual(target);
  });

  it("marks guest queued rows uneditable when editable is false", () => {
    const rows = queueRows(
      source([]),
      [
        { messageId: "m1", text: "owner", runId: RunId.make("run-1"), editable: true },
        { messageId: "m2", text: "guest", runId: RunId.make("run-2"), editable: false },
      ],
      [],
      true,
    );
    expect(rows.map((row) => editTarget(row))).toEqual([
      { runId: RunId.make("run-1"), text: "owner" },
      null,
    ]);
  });

  it("trims edited queued text and rejects blank edits", () => {
    expect(queuedEditSubmitText("  updated text  ")).toBe("updated text");
    expect(queuedEditSubmitText("   ")).toBeNull();
  });

  it("recovers cleanly when an edited queued run leaves the queue (AC12)", () => {
    const editing: ActiveQueuedEdit = {
      threadId: ThreadId.make("t-1"),
      runId: RunId.make("run-1"),
      originalText: "original queued",
      stashedDraft: "my draft",
    };

    expect(reconcileQueuedEditLeave(editing, "original queued")).toEqual({
      draft: "my draft",
      notice: null,
    });
    expect(reconcileQueuedEditLeave(editing, "   ")).toEqual({
      draft: "my draft",
      notice: null,
    });
    expect(reconcileQueuedEditLeave(editing, "edited queued")).toEqual({
      draft: "edited queued\n\nmy draft",
      notice: QUEUED_EDIT_LEFT_NOTICE,
    });
    expect(reconcileQueuedEditLeave({ ...editing, stashedDraft: "   " }, "edited queued")).toEqual({
      draft: "edited queued",
      notice: QUEUED_EDIT_LEFT_NOTICE,
    });
  });

  it("exits edit mode only when not saving and the run leaves the queue or thread changes", () => {
    const editing: ActiveQueuedEdit = {
      threadId: ThreadId.make("t-1"),
      runId: RunId.make("run-1"),
      originalText: "orig",
      stashedDraft: "",
    };
    const queuedRow = {
      key: "m1",
      messageId: "m1",
      text: "orig",
      delivery: "queued" as const,
      runId: RunId.make("run-1"),
    };
    expect(isQueuedRunPresent([queuedRow], RunId.make("run-1"))).toBe(true);
    expect(isQueuedRunPresent([], RunId.make("run-1"))).toBe(false);
    expect(shouldLeaveQueuedEdit(editing, ThreadId.make("t-1"), [queuedRow], false)).toBe(false);
    expect(shouldLeaveQueuedEdit(editing, ThreadId.make("t-1"), [], true)).toBe(false);
    expect(shouldLeaveQueuedEdit(editing, ThreadId.make("t-1"), [], false, false)).toBe(false);
    expect(shouldLeaveQueuedEdit(editing, ThreadId.make("t-1"), [], false)).toBe(true);
    expect(shouldLeaveQueuedEdit(editing, ThreadId.make("t-2"), [queuedRow], false, false)).toBe(
      true,
    );
    expect(isNotQueuedError("OrchestrationV2DispatchCommandError: Run x is not queued.")).toBe(
      true,
    );
    expect(isNotQueuedError("Network timeout")).toBe(false);
    expect(shouldLeaveOnSaveFailure("Network timeout", [], RunId.make("run-1"), false)).toBe(false);
    expect(shouldLeaveOnSaveFailure("Network timeout", [], RunId.make("run-1"), true)).toBe(true);
    expect(
      shouldLeaveOnSaveFailure(
        "OrchestrationV2DispatchCommandError: Run x is not queued.",
        [queuedRow],
        RunId.make("run-1"),
        false,
      ),
    ).toBe(true);
  });
});
