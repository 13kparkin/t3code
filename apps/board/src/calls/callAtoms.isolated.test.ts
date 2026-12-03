import { describe, expect, it, vi } from "vite-plus/test";
import { Atom, AtomRegistry } from "effect/reactivity";
import * as Result from "effect/Result";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";

import type { RecorderSnapshot } from "../connection/engineState";

const mocks = vi.hoisted(() => {
  const start = vi.fn();
  const settleScreens = vi.fn();
  const listeners: Array<(snapshot: RecorderSnapshot) => void> = [];
  Object.assign(globalThis, {
    window: {
      board: {
        recorder: {
          start,
          snapshot: () =>
            Promise.resolve({
              state: { status: "idle", failed: null },
              recordings: [],
              screenUnavailable: null,
              screenCopies: [],
            }),
          onSample: () => () => {},
          settleScreens,
          onSnapshot: (listener: (snapshot: RecorderSnapshot) => void) => {
            listeners.push(listener);
            return () => {};
          },
        },
      },
    },
  });
  const store = new Map<string, string>();
  const sent: Array<{ thread: string; text: string }> = [];
  const firstPc = Promise.withResolvers<void>();
  const secondPc = Promise.withResolvers<void>();
  return {
    start,
    settleScreens,
    listeners,
    saveCall: vi.fn(() => Promise.resolve(null)),
    store,
    sent,
    firstPc,
    secondPc,
    files: {
      list: async (_cwd: string, directory: string) => {
        const prefix = `${directory}/`;
        const children = new Map<string, string>();
        for (const path of store.keys()) {
          if (!path.startsWith(prefix)) continue;
          const [name, ...rest] = path.slice(prefix.length).split("/");
          children.set(`${prefix}${name}`, rest.length > 0 ? "directory" : "file");
        }
        return children.size === 0 ? null : [...children].map(([path, kind]) => ({ path, kind }));
      },
      read: async (_cwd: string, path: string) => store.get(path) ?? null,
      write: async (_cwd: string, path: string, contents: string) => void store.set(path, contents),
    },
  };
});
const fixture = vi.hoisted(() => {
  const PROJECT = {
    id: "p1",
    environmentId: "e1",
    workspaceRoot: "/home/user/acme",
    archivedAt: null,
  };
  const CALL = {
    id: "c0ffee11-2222",
    title: "Acme sync",
    start: "2026-12-01T09:00:00.000Z",
    app: "chrome",
    routing: { host: "api", askedAt: "2026-12-01T09:30:00.000Z" },
  } as const;
  const board = (folder: string) => ({
    id: folder,
    slug: folder,
    name: folder,
    projectId: "p1",
    orchestratorThreadId: `thread-${folder}`,
    createdAt: "2026-12-01T09:00:00.000Z",
    archived: false,
    builderCap: 2,
  });
  return { PROJECT, CALL, board };
});
const { CALL, board } = fixture;
vi.mock("../state/boardCards", () => ({
  saveCall: mocks.saveCall,
  deleteCall: vi.fn(),
  markRecorded: vi.fn(),
}));
vi.mock("../store/localState", () => ({
  localState: { read: () => Promise.resolve({ recordingConsent: true }) },
}));
vi.mock("../state/boards", () => ({
  newId: (() => {
    let n = 0;
    return () => `call-${++n}`;
  })(),
  boardEngine: () => ({ files: mocks.files }),
  projectBoardsAtom: () =>
    Atom.make({
      status: "ready",
      boards: ["api", "web"].map((folder) => ({ ok: true, folder, board: fixture.board(folder) })),
      project: { calls: [fixture.CALL] },
      projectIssue: null,
    }),
}));
vi.mock("../state/projects", () => ({
  environmentProjects: { projectsAtom: Atom.make([fixture.PROJECT]) },
}));
vi.mock("../foryou/actions", () => ({
  messageOrchestrator: async (
    _registry: AtomRegistry.AtomRegistry,
    _env: string,
    thread: string,
    text: () => Promise<string>,
  ) => {
    mocks.sent.push({ thread, text: await text() });
    if (mocks.sent.length === 2) mocks.firstPc.resolve();
    if (mocks.sent.length === 4) mocks.secondPc.resolve();
    return null;
  },
}));

import { parseProjectCallNotes } from "../domain/projectCalls";
import { recordNewCall, routeCallsAtom } from "./callAtoms";
import { callNotesRequestsAtom, requestCallRouting, sendItems } from "./notesRequests";

describe("Record a call pressed twice", () => {
  it("Given presses before main says starting, then one call is saved", async () => {
    const registry = AtomRegistry.make();
    // SAFETY: saveCall is mocked, so recordNewCall reads only listed.board.id.
    const project = {} as never;
    // SAFETY: as above, only board.id is read.
    const listed = { board: { id: "b" } } as never;
    const report = vi.fn();
    await Promise.all([
      recordNewCall(registry, project, listed, report),
      recordNewCall(registry, project, listed, report),
    ]);
    await recordNewCall(registry, project, listed, report);
    expect(mocks.saveCall).toHaveBeenCalledTimes(1);
    expect(mocks.start).toHaveBeenCalledTimes(1);
    for (const listener of mocks.listeners) {
      listener({
        state: { status: "idle", failed: null },
        recordings: [],
        screenUnavailable: null,
        screenCopies: [],
      });
    }
    await recordNewCall(registry, project, listed, report);
    expect(mocks.start).toHaveBeenCalledTimes(2);
  });
});

describe("Routing a project call", () => {
  it("Given two PCs that both see the router's notes, when both route, then one share set is kept and each board gets its own notes under the call id", async () => {
    // Routing stops a day after the ask, so the clock sits just after it.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T10:00:00.000Z") });
    for (const folder of ["api", "web"]) {
      mocks.store.set(`.agentboard/${folder}/board.json`, JSON.stringify(board(folder)));
    }
    mocks.store.set(".agentboard/_project/project.json", JSON.stringify({ calls: [CALL] }));
    mocks.store.set(
      `.agentboard/_project/artifacts/calls/${CALL.id}/notes.json`,
      JSON.stringify({
        callId: CALL.id,
        asOf: "2026-12-01T10:00:00Z",
        summary: "Acme sync.",
        decisions: [],
        actions: [],
        ticketNotes: [
          { board: "api", ticket: "T-1", text: "Ten tries a minute." },
          { board: "web", ticket: "T-1", text: "Toggle label is wrong." },
        ],
        newWork: [{ board: null, title: "Status page", why: "Customers asked." }],
      }),
    );
    // The second PC still lists the call unrouted, as a PC that has not re-read project.json does.
    const firstPc = AtomRegistry.make();
    firstPc.mount(routeCallsAtom);
    await mocks.firstPc.promise;
    AtomRegistry.make().mount(routeCallsAtom);
    await mocks.secondPc.promise;
    vi.useRealTimers();

    // The first share to each board shares the call id, so each board keeps its own request state.
    expect(Object.keys(firstPc.get(callNotesRequestsAtom)).toSorted()).toEqual([
      `_project:${CALL.id}`,
      `api:${CALL.id}`,
      `web:${CALL.id}`,
    ]);
    const saved = JSON.parse(mocks.store.get(".agentboard/_project/project.json") ?? "");
    expect(
      saved.calls[0].shares.map((share: { id: string; board: string }) => [share.id, share.board]),
    ).toEqual([
      [CALL.id, "api"],
      [CALL.id, "web"],
    ]);
    const share = (folder: string) =>
      JSON.parse(
        mocks.store.get(`.agentboard/${folder}/artifacts/calls/${CALL.id}/notes.json`) ?? "",
      );
    expect(share("api").ticketNotes).toEqual([{ ticket: "T-1", text: "Ten tries a minute." }]);
    expect(share("web").ticketNotes).toEqual([{ ticket: "T-1", text: "Toggle label is wrong." }]);
    expect(share("web").newWork).toEqual([]);
    // Main deletes the call's screenshot copy once these notes parse, as the router was their only reader.
    expect(mocks.settleScreens).toHaveBeenCalledWith(CALL.id);
    expect(mocks.sent.map((message) => message.thread).toSorted()).toEqual([
      "thread-api",
      "thread-api",
      "thread-web",
      "thread-web",
    ]);
    expect(mocks.sent[0]?.text).toContain(
      `Transcript: \`/home/user/acme/.agentboard/_project/artifacts/calls/${CALL.id}/transcript.md\``,
    );

    // Send to… makes a share with its own id, so its message must name the call the transcript is under.
    const notes = parseProjectCallNotes(
      mocks.store.get(`.agentboard/_project/artifacts/calls/${CALL.id}/notes.json`) ?? "",
    );
    if (Result.isFailure(notes)) throw new Error(notes.failure);
    const project = {
      id: ProjectId.make("p1"),
      environmentId: EnvironmentId.make("e1"),
      workspaceRoot: fixture.PROJECT.workspaceRoot,
    };
    const items = [{ list: "newWork" as const, index: 0 }];
    expect(await sendItems(firstPc, project, CALL, items, "api", notes.success)).toBeNull();
    expect(mocks.sent.at(-1)?.text.split("\n")[1]).toBe(`Project call: \`${CALL.id}\``);
  });

  it("Given a router notes.json that breaks its shape, when Route notes is pressed, then the board moves it aside and asks the host to retry", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T11:00:00.000Z") });
    const callDir = `.agentboard/_project/artifacts/calls/${CALL.id}`;
    const bad = JSON.stringify({ callId: CALL.id, ticketNotes: [{ board: "/abs/api" }] });
    mocks.store.set(`${callDir}/notes.json`, bad);
    const project = {
      id: ProjectId.make("p1"),
      environmentId: EnvironmentId.make("e1"),
      workspaceRoot: fixture.PROJECT.workspaceRoot,
    };
    await requestCallRouting(AtomRegistry.make(), project, CALL);
    vi.useRealTimers();

    const aside = `${callDir}/notes.invalid-${Date.parse("2026-12-01T11:00:00.000Z")}.json`;
    expect(mocks.store.get(aside)).toBe(bad);
    expect(mocks.store.get(`${callDir}/notes.json`)).toBe("");
    expect(mocks.sent.at(-1)?.thread).toBe("thread-api");
    expect(mocks.sent.at(-1)?.text.split("\n")[1]).toBe(
      `Retry at 2026-12-01T11:00:00.000Z: the last \`notes.json\` broke its shape, so the board moved it to \`${fixture.PROJECT.workspaceRoot}/${aside}\`. Start one \`call-router\` agent now.`,
    );
  });
});
