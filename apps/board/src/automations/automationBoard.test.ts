import { describe, expect, it } from "vite-plus/test";

import { EMPTY_PROJECT } from "../domain/projectCalls";
import type { ValidBoard } from "../store/boardFiles";
import { automationBoards, boardThread, pickedBoard } from "./automationBoard";

const board = (
  folder: string,
  orchestratorThreadId: string | null,
  archived = false,
): ValidBoard => ({
  ok: true,
  folder,
  board: {
    id: folder,
    slug: folder,
    name: `${folder} board`,
    projectId: "project",
    orchestratorThreadId,
    createdAt: "2026-12-01T00:00:00.000Z",
    archived,
    builderCap: 2,
  },
});

describe("automation boards", () => {
  const listed = automationBoards({
    status: "ready",
    project: EMPTY_PROJECT,
    projectIssue: null,
    boards: [
      board("old", "thread-old", true),
      { ok: false, folder: "broken", issue: { fields: ["name"], message: "name is missing" } },
      board("api", "thread-api"),
      board("web", "thread-web"),
      board("fresh", null),
    ],
  });

  it("lists the active boards a run can reach", () => {
    expect(listed.map((entry) => entry.folder)).toEqual(["api", "web", "fresh"]);
    expect(automationBoards({ status: "loading" })).toEqual([]);
  });

  it("saves the runs to the picked board's orchestrator thread", () => {
    expect(boardThread(pickedBoard(listed, "web"))).toEqual({ threadId: "thread-web" });
    expect(boardThread(pickedBoard(listed, null))).toEqual({ threadId: "thread-api" });
    expect(boardThread(pickedBoard(listed, "gone"))).toEqual({ threadId: "thread-api" });
    expect(boardThread(pickedBoard(listed, "fresh"))).toEqual({
      problem: "Start fresh board's orchestrator first.",
    });
    expect(boardThread(pickedBoard([], null))).toEqual({ problem: "Pick a board." });
  });
});
