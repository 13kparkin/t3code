import { describe, expect, it } from "vite-plus/test";

import type { Addition } from "../domain/additions";
import type { BoardModel } from "../state/boardModel";
import {
  canvasNotes,
  draggedNotes,
  layoutBoard,
  notePathOf,
  pinnedPaths,
  placedNote,
} from "./layout";

const emptyModel: BoardModel = {
  lanes: {
    todo: [],
    planned: [],
    building: [],
    reviewing: [],
    verifying: [],
    pr: [],
    awaiting_approval: [],
    merged: [],
    off_path: [],
  },
  unassigned: [],
};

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
    const [a, b] = layoutBoard(emptyModel, {}, 0, new Set(), [doc("a"), doc("b")]).additionLanes;
    expect([a?.width, a?.maxHeight, (a?.x ?? 0) + (a?.width ?? 0) < (b?.x ?? 0)]).toEqual([
      480,
      600,
      true,
    ]);
  });

  it("Given the first of two unframed notes resized where it sits, when laid out, then the second note does not cover it", () => {
    const notes = [doc("a"), doc("b")];
    const [slot] = layoutBoard(emptyModel, {}, 0, new Set(), notes).additionLanes;
    const resized = { x: slot?.x ?? 0, y: slot?.y ?? 0, width: 600, height: 400, from: "" };
    const [a, b] = layoutBoard(
      emptyModel,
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
