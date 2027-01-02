import { describe, expect, it } from "vite-plus/test";

import type { Addition } from "../domain/additions";
import type { Ticket } from "../domain/ticket";
import type { ThreadAgentView, BoardModel, TicketView } from "../state/boardModel";
import {
  agentsKey,
  clampDrag,
  FRAME_WIDTH,
  CARD_HEIGHT,
  FRAME_GAP,
  LANE_GAP,
  LANE_HEAD,
  LANE_BORDER,
  LANE_MAX_HEIGHT,
  LANE_PAD,
  edgeScrollStep,
  laneCardsHeight,
  LANE_WIDTH,
  LANES_TOP,
  lanesTop,
  hiddenFilters,
  layoutBoard,
  laneCount,
  laneTags,
  newLaneId,
  orderedKeys,
  reorderByDrag,
  resolveTicketLane,
  ticketLane,
  besideLanes,
  draggedNotes,
  canvasNotes,
  notePathOf,
  pinnedPaths,
  placedNote,
} from "./layout";
import { isWorking, ticketStatus } from "./ticketStatus";

const agent = (
  threadId: string,
  runState: ThreadAgentView["runState"] = "idle",
): ThreadAgentView => ({
  source: "thread",
  id: threadId,
  threadId,
  title: threadId,
  role: "task",
  registered: true,
  outsideRegistry: false,
  ticketKey: null,
  driver: null,
  model: null,
  runState,
  pendingRequest: false,
  waitingOnChildren: false,
  latestRunId: null,
  branch: null,
  parentThreadId: null,
  round: null,
  updatedAt: "2026-11-20T10:00:00.000Z",
});

const view = (
  ticket: Ticket,
  agents = 0,
  runState: ThreadAgentView["runState"] = "idle",
): TicketView => ({
  ticket,
  // The fixtures' keys follow tickets.json order, as the orchestrator appends.
  position: Number(ticket.key.slice(2)),
  agents: Array.from({ length: agents }, (_, index) => agent(`${ticket.key}-${index}`, runState)),
});
const empty: BoardModel["lanes"] = {
  todo: [],
  planned: [],
  building: [],
  reviewing: [],
  verifying: [],
  pr: [],
  awaiting_approval: [],
  merged: [],
  off_path: [],
};

const model: BoardModel = {
  lanes: {
    ...empty,
    planned: [view({ key: "T-3", title: "c", stage: "planned", dependsOn: ["T-1"] })],
    building: [
      view({ key: "T-1", title: "a", stage: "building" }, 2, "working"),
      view(
        { key: "T-2", title: "b", stage: "building", dependsOn: ["T-1", "T-404"] },
        1,
        "waiting",
      ),
      view({ key: "T-4", title: "d", stage: "building" }, 1),
    ],
    merged: [view({ key: "T-5", title: "e", stage: "merged" })],
    off_path: [view({ key: "T-6", title: "f", stage: "off_path" })],
  },
  unassigned: [],
};

describe("placing a ticket by its stage and its agents", () => {
  const now = Date.parse("2026-11-20T10:10:00.000Z");
  const recent = "2026-11-20T10:09:00.000Z";
  const working = agent("w", "working");
  const stopped = agent("s", "idle");
  const childRecent = { ...agent("c", "idle"), waitingOnChildren: true, updatedAt: recent };
  const childStale = { ...agent("c", "idle"), waitingOnChildren: true };
  it.each([
    { stage: "merged", agents: [stopped], lane: "done", word: "Stopped" },
    { stage: "off_path", agents: [working], lane: "done", word: "Working" },
    { stage: "building", agents: [stopped], lane: "waiting", word: "Stopped" },
    { stage: "awaiting_approval", agents: [], lane: "waiting", word: null },
    { stage: "reviewing", agents: [working], lane: "running", word: "Working" },
    { stage: "building", agents: [childRecent], lane: "running", word: "Working" },
    { stage: "building", agents: [childStale], lane: "waiting", word: "Idle" },
    { stage: "verifying", agents: [stopped, childStale], lane: "waiting", word: "Idle" },
    { stage: "planned", agents: [working], lane: "running", word: "Working" },
    { stage: "todo", agents: [], lane: "todo", word: null },
  ] as const)(
    "Given a $stage ticket whose agents read $word, then it sits in $lane",
    ({ stage, agents, lane, word }) => {
      expect([
        ticketLane(stage, isWorking(agents, now)),
        ticketStatus(agents, now)?.word ?? null,
      ]).toEqual([lane, word]);
    },
  );
});

describe("laying out the lanes", () => {
  const defaults = hiddenFilters(new Set());
  const layout = layoutBoard(model, {}, 0, defaults);
  const lane = (id: string, from = layout) => from.lanes.find((entry) => entry.id === id);
  const keys = (id: string, from = layout) => lane(id, from)?.frames.map((frame) => frame.key);

  it("Given tickets in four stages, when laid out with the default tags, then four lanes show, live tickets run, an idle one waits, and the Done lane is hidden", () => {
    expect(layout.lanes.map((entry) => entry.id)).toEqual([
      "for_you",
      "todo",
      "running",
      "waiting",
    ]);
    expect([keys("todo"), keys("running"), keys("waiting")]).toEqual([
      ["T-3"],
      ["T-2", "T-1"],
      ["T-4"],
    ]);
    const running = lane("running");
    expect(running?.x).toBe(40 + 2 * (LANE_WIDTH + LANE_GAP));
    expect(running?.frames.map((frame) => [frame.x, frame.y])).toEqual([
      [running!.x + LANE_PAD, LANES_TOP + LANE_HEAD],
      [running!.x + LANE_PAD, LANES_TOP + LANE_HEAD + CARD_HEIGHT + FRAME_GAP],
    ]);
    expect(running?.frames[0]?.width).toBe(FRAME_WIDTH);
  });

  it.each([
    { flipped: [], hidden: ["done", "section:archived", "section:review"] },
    {
      // Old stage:* flips from earlier versions have no effect (AC3).
      flipped: ["for_you", "done", "stage:building", "section:artifacts", "section:review"],
      hidden: ["for_you", "section:artifacts", "section:archived"],
    },
  ])(
    "Given the flips $flipped, when the filters resolve, then $hidden hide",
    ({ flipped, hidden }) => {
      expect([...hiddenFilters(new Set(flipped))]).toEqual(hidden);
    },
  );

  it("Given the Done lane shown and ticketless agents in To do, Running and Done, when laid out, then each agents frame leads its lane, and each header and tag count matches", () => {
    const agents = { todo: 1, running: 1, waiting: 0, done: 2 };
    const shown = layoutBoard(model, {}, 0, hiddenFilters(new Set(["done"])), [], 0, agents);
    expect([
      keys("todo", shown),
      keys("running", shown),
      keys("waiting", shown),
      keys("done", shown),
    ]).toEqual([
      [agentsKey("todo"), "T-3"],
      [agentsKey("running"), "T-2", "T-1"],
      ["T-4"],
      [agentsKey("done"), "T-6", "T-5"],
    ]);
    const views = new Map(
      Object.values(model.lanes).flatMap((all) => all.map((v) => [v.ticket.key, v])),
    );
    const headerCounts = (["todo", "running", "waiting", "done"] as const).map((id) =>
      laneCount(lane(id, shown)!, views, 0, agents),
    );
    expect(headerCounts).toEqual([2, 3, 1, 4]);
    const tags = laneTags(model, 0, agents);
    expect(tags.map((tag) => [tag.id, tag.label, tag.count])).toEqual([
      ["for_you", "For you", 0],
      ["todo", "To do", 2],
      ["running", "Running", 3],
      ["waiting", "Waiting", 1],
      ["done", "Done", 4],
    ]);
  });

  it("Given an old saved stage flip, when laid out, then no ticket is hidden because of it", () => {
    const laid = layoutBoard(
      model,
      {},
      0,
      hiddenFilters(new Set(["stage:planned", "stage:building"])),
    );
    expect([keys("todo", laid), keys("running", laid), keys("waiting", laid)]).toEqual([
      ["T-3"],
      ["T-2", "T-1"],
      ["T-4"],
    ]);
  });

  it("Given a hidden lane tag, when laid out, then that lane leaves and later lanes pack left", () => {
    const hidden = layoutBoard(model, {}, 0, new Set(["for_you", ...defaults]));
    expect(hidden.lanes.map((entry) => [entry.id, entry.x])).toEqual([
      ["todo", 40],
      ["running", 40 + LANE_WIDTH + LANE_GAP],
      ["waiting", 40 + 2 * (LANE_WIDTH + LANE_GAP)],
    ]);
  });

  it("Given added lanes, then tags order For you, To do, Running, Waiting, added lanes, Done; first lane wins overlaps; hiding an added lane keeps its tickets claimed; removing returns them", () => {
    const reviewLane: Addition = {
      id: "review-lane",
      title: "In review",
      asOf: "2026-11-23T09:40:00Z",
      place: "new_lane",
      stages: ["building"],
    };
    const secondLane: Addition = {
      id: "second-lane",
      title: "Second",
      asOf: "2026-11-23T09:40:00Z",
      place: "new_lane",
      tickets: ["T-1", "T-3"],
    };
    const custom = [reviewLane, secondLane];
    expect(resolveTicketLane({ key: "T-1", stage: "building" }, true, custom)).toBe(
      newLaneId("review-lane"),
    );
    expect(resolveTicketLane({ key: "T-3", stage: "planned" }, false, custom)).toBe(
      newLaneId("second-lane"),
    );
    const noAgents = { todo: 0, running: 0, waiting: 0, done: 0 };
    expect(
      laneTags(model, 1, noAgents, custom).map((tag) => [tag.id, tag.label, tag.count]),
    ).toEqual([
      ["for_you", "For you", 1],
      ["todo", "To do", 0],
      ["running", "Running", 0],
      ["waiting", "Waiting", 0],
      ["lane:review-lane", "In review", 3],
      ["lane:second-lane", "Second", 1],
      ["done", "Done", 2],
    ]);
    const shown = layoutBoard(model, {}, 0, hiddenFilters(new Set(), custom), custom);
    expect(keys("lane:review-lane", shown)).toEqual(["T-4", "T-2", "T-1"]);
    expect(keys("running", shown)).toEqual([]);
    expect(keys("waiting", shown)).toEqual([]);
    expect(keys("lane:second-lane", shown)).toEqual(["T-3"]);
    // AC5: hiding the added lane removes the lane without returning its tickets to built-in lanes.
    const hidden = layoutBoard(
      model,
      {},
      0,
      hiddenFilters(new Set(["lane:review-lane"]), custom),
      custom,
    );
    expect(lane("lane:review-lane", hidden)).toBeUndefined();
    expect([keys("running", hidden), keys("waiting", hidden)]).toEqual([[], []]);
    // AC6: removing the added lane returns its tickets to the built-in lanes.
    const removed = layoutBoard(model, {}, 0, hiddenFilters(new Set()), []);
    expect([keys("running", removed), keys("waiting", removed)]).toEqual([["T-2", "T-1"], ["T-4"]]);
  });

  const farNote: Addition = {
    id: "far",
    title: "t",
    asOf: "2026-11-23T09:40:00Z",
    place: "canvas",
    frame: { x: 3000, y: 8000, maxHeight: 500 },
    blocks: [{ type: "text", text: "x" }],
  };
  it.each([
    { name: "over a lane", at: { x: 367.5, y: 431.5 }, to: { x: 367.5, y: 640 }, notes: [] },
    { name: "clear of the lanes", at: { x: 1600, y: 40 }, to: { x: 1600, y: 40 }, notes: [] },
    {
      name: "over a lane, with a note far below",
      at: { x: 367.5, y: 431.5 },
      to: { x: 367.5, y: 640 },
      notes: [farNote],
    },
    {
      name: "over a lane, with a note just below it",
      at: { x: 367.5, y: 431.5 },
      to: { x: 367.5, y: 1190 },
      notes: [{ ...farNote, frame: { x: 344, y: 850, height: 300 } }],
    },
  ])("Given a free card $name, then it sits at $to", ({ at, to, notes }) => {
    const laid = layoutBoard(model, {}, 0, defaults, notes);
    expect(besideLanes(at, { width: 320, height: 380 }, laid)).toEqual(to);
  });

  it("Given more To do cards than a lane holds, when laid out, then the lane is capped, its cards run on to scroll, and free cards and the content sit below the cap", () => {
    const many = Array.from({ length: 20 }, (_, at) =>
      view({ key: `T-${at + 10}`, title: "x", stage: "todo" }),
    );
    const tall = layoutBoard({ ...model, lanes: { ...empty, todo: many } }, {}, 0, defaults);
    const todo = lane("todo", tall)!;
    expect(todo.height).toBe(LANE_MAX_HEIGHT);
    expect(todo.frames.at(-1)!.y).toBe(todo.y + LANE_HEAD + 19 * (CARD_HEIGHT + FRAME_GAP));
    expect(tall.content.height).toBe(todo.y + LANE_MAX_HEIGHT + 40);
    expect(besideLanes({ x: 100, y: todo.y }, { width: 320, height: 380 }, tall)).toEqual({
      x: 100,
      y: todo.y + LANE_MAX_HEIGHT + 40,
    });
  });

  it("Given 3 To do cards, when laid out, then the cards fit the lane's scroll box exactly", () => {
    const cards = Array.from({ length: 3 }, (_, at) =>
      view({ key: `T-${at + 10}`, title: "x", stage: "todo" }),
    );
    const todo = lane(
      "todo",
      layoutBoard({ ...model, lanes: { ...empty, todo: cards } }, {}, 0, defaults),
    )!;
    expect(laneCardsHeight(todo)).toBeLessThanOrEqual(todo.height - 2 * LANE_BORDER - LANE_HEAD);
  });

  it.each([
    ["mid lane", 300, 0],
    ["just inside the bottom edge zone", 580, 4],
    ["at the bottom edge", 600, 24],
    ["past the bottom edge", 640, 24],
    ["at the top edge", 100, -24],
  ])(
    "Given a dragged card's pointer %s (y %i) of a lane from 100 to 600, then the lane scrolls %i px a tick",
    (_name, y, step) => {
      expect(edgeScrollStep(y, 100, 600)).toBe(step);
    },
  );

  it("Given no saved order, when laid out, then the newest ticket in tickets.json leads each lane, across stages", () => {
    expect([keys("running", layout), keys("done", layoutBoard(model, {}, 0, new Set()))]).toEqual([
      ["T-2", "T-1"],
      ["T-6", "T-5"],
    ]);
  });

  it("Given a saved order, when laid out, then tickets the user never dragged sit on top, newest first, and the saved order follows", () => {
    expect(orderedKeys(["T-5", "T-4", "T-2", "T-1"], ["T-2", "T-9", "T-1"])).toEqual([
      "T-5",
      "T-4",
      "T-2",
      "T-1",
    ]);
    expect(keys("running", layoutBoard(model, { running: ["T-2", "T-1"] }, 0, defaults))).toEqual([
      "T-2",
      "T-1",
    ]);
  });
});

describe("laying out additions", () => {
  const base = { title: "t", asOf: "2026-11-23T09:40:00Z" };
  const blocks = [{ type: "text" as const, text: "x" }];
  const line = (id: string): Addition => ({ ...base, id, place: "orchestrator", blocks });
  const ci: Addition = { ...base, id: "ci", place: "lane", lane: "building", blocks };
  const wait: Addition = { ...base, id: "wait", place: "canvas", blocks };
  const building = (layout: ReturnType<typeof layoutBoard>) =>
    layout.lanes.find((entry) => entry.id === "running");

  it("Given a top row 500px tall (bottom at 540), when laid out, then the lanes, unframed notes, content, and free cards move below it with a 40px gap while framed notes stay put", () => {
    const framed: Addition = { ...wait, id: "framed", frame: { x: 2400, y: 80 } };
    const tall = layoutBoard(model, {}, 0, new Set(), [framed, wait], 500);
    const running = building(tall)!;
    const placed = tall.additionLanes.find((note) => note.key === "framed");
    const unframed = tall.additionLanes.find((note) => note.key === "wait");
    expect([
      running.y,
      running.frames[0]?.y,
      unframed?.y,
      placed?.x,
      placed?.y,
      tall.content.height,
      besideLanes({ x: 100, y: running.y }, { width: 320, height: 380 }, tall).y,
    ]).toEqual([
      580,
      580 + LANE_HEAD,
      580,
      2400,
      80,
      Math.max(...[...tall.lanes, ...tall.additionLanes].map((box) => box.y + box.height)) + 40,
      running.y + running.height + 40,
    ]);
  });

  it("Given a top row that fits or shrinks back below the default height, then lanes stay at LANES_TOP, and fractional heights round up", () => {
    expect([lanesTop(0), lanesTop(300), lanesTop(360), lanesTop(420.2)]).toEqual([
      LANES_TOP,
      LANES_TOP,
      LANES_TOP,
      501,
    ]);
    const grown = building(layoutBoard(model, {}, 0, new Set(), [], 500));
    const shrunk = building(layoutBoard(model, {}, 0, new Set(), [], 360));
    expect([grown?.y, shrunk?.y]).toEqual([580, LANES_TOP]);
  });

  it("Given orchestrator lines without a measured top row height, when laid out, then lanes stay at LANES_TOP instead of double-counting an estimate", () => {
    const laid = building(layoutBoard(model, {}, 0, new Set(), [line("a"), line("b")]));
    expect([laid?.y, laid?.frames[0]?.y]).toEqual([LANES_TOP, LANES_TOP + LANE_HEAD]);
  });

  it("Given a lane card for the building stage, when laid out, then it leads the Waiting lane, because no agent runs it", () => {
    const laid = layoutBoard(model, {}, 0, new Set(["stage:merged", "stage:off_path"]), [ci]);
    const frames = (id: string) =>
      laid.lanes.find((entry) => entry.id === id)?.frames.map((frame) => [frame.key, frame.y]);
    expect([frames("running"), frames("waiting")]).toEqual([
      [
        ["T-2", 474],
        ["T-1", 534],
      ],
      [
        ["__add:ci", 474],
        ["T-4", 622],
      ],
    ]);
  });

  it("Given canvas notes, when laid out, then one with no frame is a lane after the stage lanes, a framed one keeps its frame, the canvas covers both, and a free card between them stays", () => {
    const framed: Addition = {
      ...wait,
      id: "framed",
      frame: { x: 2400, y: 40, width: 400, maxHeight: 500 },
    };
    const unframed = layoutBoard(model, {}, 0, new Set(), [wait]);
    const both = layoutBoard(model, {}, 0, new Set(), [framed, wait]);
    const clear = { x: 1900, y: 600 };
    expect([
      unframed.additionLanes,
      unframed.content.width,
      both.additionLanes,
      both.content.width,
      besideLanes(clear, { width: 320, height: 380 }, both),
    ]).toEqual([
      [{ key: "wait", x: 1560, y: 440, width: 288, height: 314 }],
      1888,
      [
        { key: "framed", x: 2400, y: 40, width: 400, height: 500, maxHeight: 500 },
        { key: "wait", x: 1560, y: 440, width: 288, height: 314 },
      ],
      2840,
      clear,
    ]);
  });

  it("Given notes the user dragged, when the orchestrator has not placed them since, then the drag wins, and a new place from the orchestrator wins over an older drag", () => {
    const framed: Addition = { ...wait, id: "framed", frame: { x: 2400, y: 40, maxHeight: 500 } };
    const moved: Addition = { ...wait, id: "moved", frame: { x: 900, y: 900 } };
    const drag = (from: string) => ({ x: 100, y: 120, from });
    const places = draggedNotes([wait, framed, moved, ci], {
      "note:wait": drag(""),
      "note:framed": drag("2400,40"),
      "note:moved": drag("2400,40"),
    }).map((item) => [item.id, item.place === "canvas" ? item.frame : null]);
    expect(places).toEqual([
      ["wait", { x: 100, y: 120 }],
      ["framed", { x: 100, y: 120, maxHeight: 500 }],
      ["moved", { x: 900, y: 900 }],
      ["ci", null],
    ]);
  });
});

describe("file notes", () => {
  const base = { title: "Design", asOf: "2026-11-23T09:40:00Z" };
  const doc = (id: string, frame?: { x: number; y: number }): Addition => ({
    ...base,
    id,
    place: "canvas",
    blocks: [{ type: "file", path: `${id}.md` }],
    ...(frame === undefined ? {} : { frame }),
  });

  it("Given saved boxes and a hidden AI note, when the canvas notes are picked, then open pins with good paths show and the hidden note is listed by title", () => {
    const notes = canvasNotes(
      [doc("shown"), doc("gone")],
      pinnedPaths({
        "note:md:artifacts/a.md": { x: 0, y: 0, open: true },
        "note:md:artifacts/b.md": { x: 0, y: 0, open: false },
        "note:md:../c.md": { x: 0, y: 0, open: true },
        "note:shown": { x: 5, y: 5, from: "" },
      }),
      { "add:gone": "archived", "add:shown": "done" },
    );
    expect([
      notes.shown.map((item) => [item.id, item.place === "new_lane" ? null : item.blocks]),
      notes.hidden,
    ]).toEqual([
      [
        ["shown", [{ type: "file", path: "shown.md" }]],
        ["md:artifacts/a.md", [{ type: "file", path: "artifacts/a.md" }]],
      ],
      [{ key: "add:gone", label: "Design" }],
    ]);
  });

  it("Given a note the user resized, when they move it, then the size stays, and a new place from the orchestrator drops both", () => {
    const resized = placedNote(
      { x: 0, y: 0, open: true },
      { x: 0, y: 0, width: 600, height: 400, from: "" },
    );
    const moved = placedNote(resized, { x: 50, y: 60, from: "" });
    const framed = (frame: { x: number; y: number }) =>
      draggedNotes([doc("d", frame)], { "note:d": { ...moved, from: "10,10" } }).map((item) =>
        item.place === "canvas" ? item.frame : null,
      );
    expect([moved, framed({ x: 10, y: 10 }), framed({ x: 20, y: 20 })]).toEqual([
      { x: 50, y: 60, width: 600, height: 400, open: true, from: "" },
      [{ x: 50, y: 60, width: 600, height: 400 }],
      [{ x: 20, y: 20 }],
    ]);
  });

  it("Given two unframed file notes, when laid out, then each is 480 wide with a 600 max height and they do not overlap", () => {
    const [a, b] = layoutBoard(model, {}, 0, new Set(), [doc("a"), doc("b")]).additionLanes;
    expect([a?.width, a?.maxHeight, (a?.x ?? 0) + (a?.width ?? 0) < (b?.x ?? 0)]).toEqual([
      480,
      600,
      true,
    ]);
  });

  it("Given the first of two unframed notes resized where it sits, when laid out, then the second note does not cover it", () => {
    const notes = [doc("a"), doc("b")];
    const [slot] = layoutBoard(model, {}, 0, new Set(), notes).additionLanes;
    const resized = { x: slot?.x ?? 0, y: slot?.y ?? 0, width: 600, height: 400, from: "" };
    const [a, b] = layoutBoard(
      model,
      {},
      0,
      new Set(),
      draggedNotes(notes, { "note:a": resized }),
    ).additionLanes;
    const overlap = (one: typeof a, two: typeof a) =>
      one !== undefined &&
      two !== undefined &&
      one.x < two.x + two.width &&
      two.x < one.x + one.width &&
      one.y < two.y + two.height &&
      two.y < one.y + one.height;
    expect([a?.width, overlap(a, b)]).toEqual([600, false]);
  });

  it.each([
    ["/p/.agentboard/x/artifacts/T-1/design.md", "artifacts/T-1/design.md"],
    ["/p/.agentboard/x-2/a.md", null],
    ["/p/src/a.md", null],
    ["/p/.agentboard/x/notes.txt", null],
  ])("Given %s, when its note path is read, then it is %s", (absolutePath, want) => {
    expect(notePathOf("/p/.agentboard/x", absolutePath)).toBe(want);
  });
});

describe("dragging a frame", () => {
  const building = layoutBoard(
    model,
    {},
    0,
    new Set(["stage:merged", "stage:off_path"]),
  ).lanes.find((entry) => entry.id === "running")!;
  const [first] = building.frames;
  if (first === undefined) throw new Error("the building lane has no frame");

  it("Given a frame dragged past its neighbor's center, when dropped, then it takes the neighbor's place", () => {
    expect(reorderByDrag(building, "T-2", first.height + FRAME_GAP + 1)).toEqual(["T-1", "T-2"]);
    expect(reorderByDrag(building, "T-1", -first.height - FRAME_GAP - 1)).toEqual(["T-1", "T-2"]);
  });

  it("Given a short drag, when dropped, then the order stays", () => {
    expect(reorderByDrag(building, "T-2", 10)).toEqual(["T-2", "T-1"]);
  });

  it("Given a drag past the lane, when clamped, then the frame stays inside it", () => {
    expect(clampDrag(building, first, -500)).toBe(0);
    const last = building.frames.at(-1)!;
    expect(clampDrag(building, first, 5000)).toBe(last.y - first.y);
  });
});
