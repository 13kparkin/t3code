import { describe, expect, it } from "vite-plus/test";

import type { ForYouCard, ForYouItem } from "./forYou";
import { NO_PHONE_MEMORY, type PhoneAgent, type PhoneBoard, phoneEvents } from "./phoneEvents";

const met = { met: true };
const item = (id: string, kind: "merge_approval" | "question" | "gate"): ForYouCard => {
  const base = { id, title: `Title ${id}`, body: "", status: "open", createdAt: "" } as const;
  const parsed: ForYouItem =
    kind === "merge_approval"
      ? {
          ...base,
          kind,
          ticket: "T-106-3",
          conditions: {
            ci_green: met,
            reviews_fixed: met,
            delta_rereviewed: met,
            readmes_pass: met,
            parent_ready: met,
            smoke_named: met,
          },
        }
      : { ...base, kind };
  return { origin: "file", id, item: parsed };
};
const request = (id: string, kind: "approval" | "secret"): ForYouCard => ({
  origin: "engine",
  id,
  request: { kind, id, threadId: "t", threadTitle: "Builder", createdAt: "" },
});
const agent = (id: string, status: string): PhoneAgent => ({
  id,
  title: `[T-1] ${id}`,
  status,
  activityRunStatus: null,
  pendingBackgroundTasks: [],
});
const board = (
  cards: ReadonlyArray<ForYouCard>,
  agents: ReadonlyArray<PhoneAgent> = [],
  loaded = true,
): PhoneBoard => ({
  projectId: "p1",
  projectName: "Repo",
  workspaceRoot: "/home/me/repo",
  folder: "t3-board",
  boardId: "b1",
  boardName: "T3 board",
  orchestratorThreadId: "orch",
  loaded,
  open: cards.map((card) => ({ id: card.id, title: `Title ${card.id}`, card })),
  agents,
});
const sent = (kind: string, title: string, route: string) => ({
  kind,
  title,
  body: "T3 board",
  data: { route, project: "/home/me/repo" },
});

const eventsAfter = (before: PhoneBoard | null, after: PhoneBoard) => {
  const memory = before === null ? NO_PHONE_MEMORY : phoneEvents(NO_PHONE_MEMORY, [before]).memory;
  return phoneEvents(memory, [after]).events;
};

describe("phoneEvents", () => {
  it.each([
    [
      "a new merge card is merge, named by its ticket",
      board([]),
      board([item("m1", "merge_approval")]),
      [sent("merge", "Merge ready, T-106-3", "foryou/t3-board/m1")],
    ],
    [
      "a new question item is question",
      board([]),
      board([item("q1", "question")]),
      [sent("question", "Question, Title q1", "foryou/t3-board/q1")],
    ],
    [
      "a new engine secret request is question",
      board([]),
      board([request("s1", "secret")]),
      [sent("question", "Question, Title s1", "foryou/t3-board/s1")],
    ],
    [
      "any other new item is for_you",
      board([]),
      board([item("g1", "gate")]),
      [sent("for_you", "For you, Title g1", "foryou/t3-board/g1")],
    ],
    [
      "a new engine approval is for_you",
      board([]),
      board([request("a1", "approval")]),
      [sent("for_you", "For you, Title a1", "foryou/t3-board/a1")],
    ],
    [
      "a working thread that completed is agent_finished",
      board([], [agent("builder", "running")]),
      board([], [agent("builder", "completed")]),
      [sent("agent_finished", "Finished, [T-1] builder", "agent/t3-board/builder")],
    ],
    [
      "a working thread that failed is agent_failed",
      board([], [agent("builder", "running")]),
      board([], [agent("builder", "failed")]),
      [sent("agent_failed", "Failed, [T-1] builder", "agent/t3-board/builder")],
    ],
    [
      "a first look sends nothing, so a restart replays nothing",
      null,
      board([item("m1", "merge_approval")], [agent("builder", "completed")]),
      [],
    ],
    [
      "a board that has not loaded records nothing and sends nothing",
      board([], [], false),
      board([item("m1", "merge_approval")]),
      [],
    ],
    [
      "an item already open sends nothing",
      board([item("q1", "question")]),
      board([item("q1", "question")]),
      [],
    ],
    ["an item resolved sends nothing", board([item("q1", "question")]), board([]), []],
    [
      "a thread that was never working sends nothing",
      board([], [agent("builder", "idle")]),
      board([], [agent("builder", "completed")]),
      [],
    ],
    [
      "a thread the user stopped sends nothing",
      board([], [agent("builder", "running")]),
      board([], [agent("builder", "interrupted")]),
      [],
    ],
  ])("%s", (_, before, after, events) => {
    expect(eventsAfter(before, after)).toEqual(events);
  });

  it("does not send a card again when it comes back", () => {
    const shown = phoneEvents(NO_PHONE_MEMORY, [board([item("q1", "question")])]);
    const gone = phoneEvents(shown.memory, [board([])]);
    expect(phoneEvents(gone.memory, [board([item("q1", "question")])]).events).toEqual([]);
  });

  it("keeps apart two projects that hold the same board id, so a new card sends once", () => {
    const copied = (cards: ReadonlyArray<ForYouCard>) => ({
      ...board(cards),
      projectId: "p2",
      workspaceRoot: "/home/me/copy",
    });
    const boards = (cards: ReadonlyArray<ForYouCard>) => [copied(cards), board([])];
    const first = phoneEvents(NO_PHONE_MEMORY, boards([]));
    const added = phoneEvents(first.memory, boards([item("q1", "question")]));
    const again = phoneEvents(added.memory, boards([item("q1", "question")]));
    expect([added.events.length, again.events.length]).toEqual([1, 0]);
  });
});
