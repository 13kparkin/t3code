import { describe, expect, it } from "vite-plus/test";

import type { RecorderSnapshot } from "../connection/engineState";
import { type Board, type CallEvent, parseBoard } from "../domain/board";
import type { Recording } from "../domain/recording";
import {
  changeCardState,
  createBoard,
  editCall,
  type ProjectFiles,
  putCall,
  updateBoard,
} from "../store/boardFiles";
import { cancelMove, moveBlocker, moveCall, type MovePorts, resumeMoves } from "./moveCall";

const CWD = "/work/project";
const CALL = "c0ffee00-1111-2222-3333-444455556666";
const DIR = (folder: string) => `.agentboard/${folder}/artifacts/calls/${CALL}`;
const call: CallEvent = {
  id: CALL,
  title: "Design sync",
  start: "2026-12-03T09:00:00.000Z",
  app: "chrome",
  recordedAt: "2026-12-03T09:01:00.000Z",
};

/** The engine's files, the main-process move over them, and an engine that replays a known command id. */
async function project() {
  const store = new Map<string, string>();
  const files: ProjectFiles = {
    list: async (_cwd, directory) => {
      const children = new Map<string, string>();
      for (const path of store.keys()) {
        if (!path.startsWith(`${directory}/`)) continue;
        const [name, ...rest] = path.slice(directory.length + 1).split("/");
        children.set(`${directory}/${name}`, rest.length > 0 ? "directory" : "file");
      }
      return children.size === 0 ? null : [...children].map(([path, kind]) => ({ path, kind }));
    },
    read: async (_cwd, path) => store.get(path) ?? null,
    write: async (_cwd, path, contents) => void store.set(path, contents),
  };
  const messages: Array<{ thread: string; commandId: string; text: string }> = [];
  let failAt = 0;
  let effects = 0;
  const effect = () => {
    effects += 1;
    if (effects === failAt) throw new Error("crashed");
  };
  const counted: ProjectFiles = {
    ...files,
    write: async (cwd, path, contents) => {
      effect();
      await files.write(cwd, path, contents);
    },
  };
  let refuse = false;
  const ports: MovePorts = {
    files: counted,
    cwd: CWD,
    newId: () => "m1",
    moveFiles: async ({ from, to, callId, moveId }) => {
      effect();
      if (refuse) return "refused conflict";
      const [src, dst] = [`.agentboard/${from}/artifacts/calls/${callId}/`, `${DIR(to)}/`];
      if (!store.has(`${src}transcript.md`)) return "moved";
      for (const [path, text] of store) {
        if (!path.startsWith(src)) continue;
        const name = path.slice(src.length);
        store.set(`${dst}${name === "notes.json" ? `notes.moved-${moveId}.json` : name}`, text);
        store.delete(path);
      }
      return "moved";
    },
    send: async (thread, text, commandId) => {
      effect();
      if (!messages.some((sent) => sent.commandId === commandId)) {
        messages.push({ thread, commandId, text });
      }
      return null;
    },
  };
  for (const name of ["a", "b"]) {
    const { folder } = await createBoard(files, CWD, {
      id: `board-${name}`,
      projectId: "586df7d0-cfc5-44b8-957a-ae03fb872e67",
      name: name.toUpperCase(),
      createdAt: "2026-11-20T06:00:00.000Z",
    });
    await updateBoard(files, CWD, folder, { orchestratorThreadId: `o-${folder}` });
  }
  await putCall(files, CWD, "a", call);
  for (const key of [
    CALL,
    `take:${CALL}/2026-12-03T09:01:00.000Z/me.wav`,
    `file:artifacts/calls/${CALL}/transcript.md`,
    `file:artifacts/calls/${CALL}/notes.json`,
    `dir:artifacts/calls/${CALL}`,
    `dir:artifacts/calls/${CALL}/shots`,
    "T-1",
  ]) {
    await changeCardState(files, CWD, "a", key, "done");
  }
  store.set(`${DIR("a")}/transcript.md`, "# Design sync\n");
  store.set(`${DIR("a")}/notes.json`, "{}");
  const board = (folder: string): Board => {
    const parsed = parseBoard(store.get(`.agentboard/${folder}/board.json`) ?? "");
    if (parsed._tag === "Failure") throw new Error(parsed.failure.message);
    return parsed.success;
  };
  return {
    store,
    files,
    ports,
    messages,
    board,
    failAt: (at: number) => {
      effects = 0;
      failAt = at;
    },
    refuse: (on: boolean) => (refuse = on),
  };
}

const moved = (fixture: Awaited<ReturnType<typeof project>>) => ({
  source: {
    calls: fixture.board("a").calls,
    cardStates: fixture.board("a").cardStates,
    files: [...fixture.store.keys()].filter((path) => path.startsWith(DIR("a"))),
  },
  target: {
    calls: fixture.board("b").calls,
    cardStates: fixture.board("b").cardStates,
    files: [...fixture.store.keys()].filter((path) => path.startsWith(DIR("b"))).toSorted(),
  },
  messages: fixture.messages.map(({ thread, commandId }) => [thread, commandId]),
});

const DONE = {
  source: { calls: [], cardStates: { "T-1": "done" }, files: [] },
  target: {
    calls: [call],
    cardStates: {
      [CALL]: "done",
      [`take:${CALL}/2026-12-03T09:01:00.000Z/me.wav`]: "done",
      [`file:artifacts/calls/${CALL}/transcript.md`]: "done",
      [`dir:artifacts/calls/${CALL}`]: "done",
      [`dir:artifacts/calls/${CALL}/shots`]: "done",
    },
    files: [`${DIR("b")}/notes.moved-m1.json`, `${DIR("b")}/transcript.md`],
  },
  messages: [
    ["o-b", "board-move:m1:notes:o-b"],
    ["o-a", "board-move:m1:left:o-a"],
  ],
};

describe("moving a call to another board", () => {
  it("Given a transcribed call with notes, when it moves, then its record, card keys and folder leave the source and the target is told once to file notes", async () => {
    const fixture = await project();
    expect(
      await moveCall(fixture.ports, { from: "a", callId: CALL, to: "b", hasTakes: false }),
    ).toBeNull();
    expect(moved(fixture)).toEqual(DONE);
    const [notes, left] = fixture.messages;
    expect(left?.text).toContain("Call moved: call");
    expect(left?.text).toContain(`${CWD}/${DIR("b")}/notes.moved-m1.json`);
    expect(notes?.text).toContain(`Transcript: \`${CWD}/${DIR("b")}/transcript.md\``);
    expect(notes?.text).toContain(`Notes: \`${CWD}/${DIR("b")}/notes.json\``);
  });

  it.each([1, 2, 3, 4, 5, 6])(
    "Given a crash after step %i, when the move resumes, then it reaches the same end state with one message per command id",
    async (step) => {
      const fixture = await project();
      fixture.failAt(step + 1);
      await expect(
        moveCall(fixture.ports, { from: "a", callId: CALL, to: "b", hasTakes: false }),
      ).rejects.toThrow("crashed");
      fixture.failAt(0);
      expect(await resumeMoves(fixture.ports)).toEqual([]);
      expect(moved(fixture)).toEqual(DONE);
      expect(await resumeMoves(fixture.ports)).toEqual([]);
      expect(moved(fixture)).toEqual(DONE);
    },
  );

  it.each([
    ["a live", false],
    ["an archived", true],
  ])(
    "Given an unfinished move and %s board with a warning, when resumed automatically, then nothing is written",
    async (_case, archived) => {
      const fixture = await project();
      fixture.failAt(2);
      await moveCall(fixture.ports, { from: "a", callId: CALL, to: "b", hasTakes: false }).catch(
        () => null,
      );
      fixture.failAt(0);
      const path = ".agentboard/b/board.json";
      const damaged = { ...JSON.parse(fixture.store.get(path) ?? ""), calls: [{}], archived };
      fixture.store.set(path, JSON.stringify(damaged));
      const before = new Map(fixture.store);
      expect(await resumeMoves(fixture.ports, true)).toEqual([]);
      expect(fixture.store).toEqual(before);
    },
  );

  it("Given the main process refuses, when the move started here, then the mark goes and the reason shows; when a resume is refused, then the mark stays", async () => {
    const fixture = await project();
    fixture.refuse(true);
    expect(
      await moveCall(fixture.ports, { from: "a", callId: CALL, to: "b", hasTakes: false }),
    ).toContain("conflict");
    expect(fixture.board("a").calls).toEqual([call]);

    fixture.failAt(2);
    await moveCall(fixture.ports, { from: "a", callId: CALL, to: "b", hasTakes: false }).catch(
      () => null,
    );
    fixture.failAt(0);
    expect(await resumeMoves(fixture.ports)).toEqual([expect.stringContaining("conflict")]);
    expect(fixture.board("a").calls?.[0]?.move).toEqual({ id: "m1", from: "a", to: "b" });
  });

  it("Given the engine still sees the source transcript after the main move, then the move stops before the target gets the call", async () => {
    const fixture = await project();
    const ports = { ...fixture.ports, moveFiles: async () => "moved" as const };
    expect(
      await moveCall(ports, { from: "a", callId: CALL, to: "b", hasTakes: false }),
    ).not.toBeNull();
    expect(fixture.board("b").calls ?? []).toEqual([]);
    expect(fixture.messages).toEqual([]);
  });

  it("Given a move stopped before the files moved, when it is cancelled, then the call stays on the source with no mark; once the files moved, cancel is refused", async () => {
    const fixture = await project();
    fixture.failAt(2);
    await moveCall(fixture.ports, { from: "a", callId: CALL, to: "b", hasTakes: false }).catch(
      () => null,
    );
    fixture.failAt(0);
    const move = { id: "m1", from: "a", to: "b" };
    expect(await cancelMove(fixture.ports, move, CALL)).toBeNull();
    expect(fixture.board("a").calls).toEqual([call]);

    fixture.failAt(3);
    await moveCall(fixture.ports, { from: "a", callId: CALL, to: "b", hasTakes: false }).catch(
      () => null,
    );
    fixture.failAt(0);
    expect(await cancelMove(fixture.ports, move, CALL)).not.toBeNull();
    expect(await resumeMoves(fixture.ports)).toEqual([]);
    expect(moved(fixture)).toEqual(DONE);
  });

  it("Given the folder move stopped after the notes were set aside, when the move is cancelled, then the source gets its notes.json back", async () => {
    const fixture = await project();
    fixture.failAt(2);
    await moveCall(fixture.ports, { from: "a", callId: CALL, to: "b", hasTakes: false }).catch(
      () => null,
    );
    fixture.failAt(0);
    fixture.store.set(`${DIR("a")}/notes.moved-m1.json`, "{}");
    fixture.store.delete(`${DIR("a")}/notes.json`);
    expect(await cancelMove(fixture.ports, { id: "m1", from: "a", to: "b" }, CALL)).toBeNull();
    expect(fixture.store.get(`${DIR("a")}/notes.json`)).toBe("{}");
    expect(fixture.board("a").calls).toEqual([call]);
  });

  it("Given no audio on this PC and no transcript, when it moves, then it is refused with nothing written", async () => {
    const fixture = await project();
    fixture.store.delete(`${DIR("a")}/transcript.md`);
    const before = fixture.store.get(".agentboard/a/board.json");
    expect(
      await moveCall(fixture.ports, { from: "a", callId: CALL, to: "b", hasTakes: false }),
    ).toContain("another PC");
    expect(fixture.store.get(".agentboard/a/board.json")).toBe(before);
  });

  it("Given a call that moved, when the source's open editor saves it, then the save fails and the source does not get it back", async () => {
    const fixture = await project();
    await moveCall(fixture.ports, { from: "a", callId: CALL, to: "b", hasTakes: false });
    await expect(
      editCall(fixture.files, CWD, "a", { ...call, title: "Renamed" }),
    ).rejects.toThrow();
    expect(fixture.board("a").calls).toEqual([]);
    await editCall(fixture.files, CWD, "b", { ...call, title: "Renamed" });
    expect(fixture.board("b").calls).toEqual([{ ...call, title: "Renamed" }]);
  });
});

const take = (fields: Partial<Recording>): Recording => ({
  callId: CALL,
  boardId: "board-a",
  title: "Design sync",
  app: "chrome",
  exe: "chrome.exe",
  targetPid: 1200,
  startedAt: "2026-12-03T09:01:00.000Z",
  endedAt: "2026-12-03T09:30:00.000Z",
  endReason: "stopped",
  error: null,
  tracks: [],
  deleteAfter: "2026-12-10T09:30:00.000Z",
  ...fields,
});
const snapshot = (
  recordings: ReadonlyArray<Recording>,
  state: RecorderSnapshot["state"] = { status: "idle", failed: null },
): RecorderSnapshot => ({ state, recordings, screenUnavailable: null, screenCopies: [] });

describe("when a call can't move", () => {
  const here = { recorder: null, job: undefined, notesSending: false, hasTranscript: true };
  it.each([
    ["a transcribed call", call, here, null],
    [
      "the call recording now",
      call,
      {
        ...here,
        recorder: snapshot([], {
          status: "recording",
          callId: CALL,
          title: "Design sync",
          startedAt: "2026-12-03T09:01:00.000Z",
          micMissing: false,
          screen: null,
        }),
      },
      "Recording",
    ],
    [
      "a take that has not ended",
      call,
      { ...here, recorder: snapshot([take({ endedAt: null })]) },
      "Transcribing",
    ],
    [
      "a running transcription",
      call,
      { ...here, job: { status: "running", done: 1, total: 3 } },
      "Transcribing",
    ],
    [
      "ended takes with no job yet",
      call,
      { ...here, recorder: snapshot([take({})]) },
      "Transcribing",
    ],
    [
      "a failed transcription with its audio here",
      call,
      {
        ...here,
        hasTranscript: false,
        recorder: snapshot([take({})]),
        job: { status: "failed", message: "Busy", missingModel: false },
      },
      null,
    ],
    ["notes still sending", call, { ...here, notesSending: true }, "Sending notes"],
    ["a call never recorded", { ...call, recordedAt: undefined }, here, "Not recorded"],
    [
      "no audio here and no transcript",
      call,
      { ...here, hasTranscript: false },
      "No audio or transcript here",
    ],
  ] as const)("Given %s, then the menu hint is %j", (_name, subject, state, hint) => {
    const { recordedAt, ...rest } = subject;
    expect(moveBlocker(recordedAt === undefined ? rest : subject, state)).toBe(hint);
  });
});
