import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { BOARDS_DIR, type CallEvent } from "../domain/board";
import { type CallNotes, callNotesMessage, callNotesPath } from "../domain/callNotes";
import {
  callRoutingMessage,
  type ItemRef,
  parseProjectCallNotes,
  planShares,
  PROJECT_DIR,
  type ProjectCall,
  type ProjectCallNotes,
  projectNotesPath,
  projectTranscriptPath,
  type Share,
  shareNotes,
} from "../domain/projectCalls";
import { boardEngine, newId, projectBoardsAtom } from "../state/boards";
import { messageOrchestrator } from "../state/orchestratorMessage";
import { nullIfTooLarge } from "../domain/storeRead";
import { parseTickets } from "../domain/ticket";
import {
  changeProject,
  isLiveBoard,
  listBoards,
  type ProjectFiles,
  readBoard,
} from "../store/boardFiles";
import { errorText } from "./speech";

type NotesRequest =
  | { readonly status: "sending" | "sent" }
  | { readonly status: "failed"; readonly message: string };

/** By `notesRequestKey`, on this PC only. The notes card itself comes from `notes.json`. */
export const callNotesRequestsAtom = Atom.make<Readonly<Record<string, NotesRequest>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("call-notes-requests"),
);

/** A project call's first share to each board has the call's id, so a request is keyed by its board too. `_project` is the routing request. */
export const notesRequestKey = (folder: string, id: string) => `${folder}:${id}`;

/** Runs one request under `key`, once at a time, and keeps its outcome. */
async function track(
  registry: AtomRegistry.AtomRegistry,
  key: string,
  run: () => Promise<NotesRequest>,
) {
  if (registry.get(callNotesRequestsAtom)[key]?.status === "sending") return;
  const set = (request: NotesRequest) =>
    registry.update(callNotesRequestsAtom, (all) => ({ ...all, [key]: request }));
  set({ status: "sending" });
  set(
    await run().catch((cause): NotesRequest => ({ status: "failed", message: errorText(cause) })),
  );
}

const outcome = (failure: string | null): NotesRequest =>
  failure === null ? { status: "sent" } : { status: "failed", message: failure };

export type CallProject = Pick<EnvironmentProject, "id" | "environmentId" | "workspaceRoot">;

/** Sends `folder`'s orchestrator `Call notes:`. With `share`, it first writes `share.notes` to `notes.json` if absent, so the orchestrator files it without an agent, and names `share.projectCall` as the call the transcript is under. */
export async function requestCallNotes(
  registry: AtomRegistry.AtomRegistry,
  project: Pick<EnvironmentProject, "environmentId" | "workspaceRoot">,
  folder: string,
  call: Pick<CallEvent, "id" | "title">,
  transcript: string,
  share?: { readonly notes: CallNotes; readonly projectCall: string },
) {
  const { files } = boardEngine(registry, project.environmentId);
  const path = `${BOARDS_DIR}/${folder}/${callNotesPath(call.id)}`;
  return track(registry, notesRequestKey(folder, call.id), async () => {
    if (share !== undefined && (await files.read(project.workspaceRoot, path)) === null) {
      await files.write(project.workspaceRoot, path, `${JSON.stringify(share.notes, null, 2)}\n`);
    }
    // Read fresh, since the orchestrator may have started while the transcript was written.
    const { orchestratorThreadId } = await readBoard(files, project.workspaceRoot, folder);
    if (orchestratorThreadId === null) {
      return outcome("Start this board's orchestrator, then press Write call notes.");
    }
    return outcome(
      await messageOrchestrator(registry, project.environmentId, orchestratorThreadId, async () =>
        callNotesMessage({
          callId: call.id,
          title: call.title,
          projectCall: share?.projectCall,
          transcript,
          notes: `${project.workspaceRoot}/${path}`,
        }),
      ),
    );
  });
}

const unarchivedBoards = async (files: ProjectFiles, cwd: string) =>
  (await listBoards(files, cwd, false)).filter(isLiveBoard);

const changeCall = (
  registry: AtomRegistry.AtomRegistry,
  project: CallProject,
  callId: string,
  change: (call: ProjectCall) => ProjectCall,
) =>
  changeProject(
    boardEngine(registry, project.environmentId).files,
    project.workspaceRoot,
    (store) => ({
      ...store,
      calls: store.calls.map((call) => (call.id === callId ? change(call) : call)),
    }),
  ).finally(() => registry.refresh(projectBoardsAtom(project.id)));

/** Asks the first unarchived board with an orchestrator, by folder, to route a project call. */
export async function requestCallRouting(
  registry: AtomRegistry.AtomRegistry,
  project: CallProject,
  call: Pick<CallEvent, "id" | "title">,
) {
  return track(registry, notesRequestKey(PROJECT_DIR, call.id), async () => {
    const { files } = boardEngine(registry, project.environmentId);
    const boards = await unarchivedBoards(files, project.workspaceRoot);
    const host = boards.find((listed) => listed.board.orchestratorThreadId !== null);
    if (host?.board.orchestratorThreadId == null) {
      return outcome("Start an orchestrator on any board in this project, then press Route notes.");
    }
    const now = new Date();
    const notesPath = projectNotesPath(call.id);
    const old = await files.read(project.workspaceRoot, notesPath);
    let retry: { at: string; movedTo: string } | undefined;
    if (old !== null && Result.isFailure(parseProjectCallNotes(old))) {
      retry = {
        at: now.toISOString(),
        movedTo: notesPath.replace(/notes\.json$/, `notes.invalid-${now.getTime()}.json`),
      };
      await files.write(project.workspaceRoot, retry.movedTo, old);
      // shortcut: the files API has no remove, so an empty notes.json stands for a missing one; upgrade when it has one.
      await files.write(project.workspaceRoot, notesPath, "");
      registry.refresh(routerNotesAtom(routerNotesKey(project, call.id)));
    }
    await changeCall(registry, project, call.id, (saved) => ({
      ...saved,
      routing: { host: host.folder, askedAt: now.toISOString() },
    }));
    return outcome(
      await messageOrchestrator(
        registry,
        project.environmentId,
        host.board.orchestratorThreadId,
        async () =>
          callRoutingMessage({
            callId: call.id,
            title: call.title,
            workspaceRoot: project.workspaceRoot,
            boards: boards.map((listed) => ({ folder: listed.folder, name: listed.board.name })),
            retry,
          }),
      ),
    );
  });
}

/** Writes one share's `notes.json` if absent and sends its board `Call notes:`. A resend is safe: the brief skips the agent and the `-filed` id stops a second filing. */
export const deliverShare = (
  registry: AtomRegistry.AtomRegistry,
  project: CallProject,
  call: Pick<CallEvent, "id" | "title">,
  share: Share,
  notes: ProjectCallNotes,
) =>
  requestCallNotes(
    registry,
    project,
    share.board,
    { id: share.id, title: call.title },
    `${project.workspaceRoot}/${projectTranscriptPath(call.id)}`,
    { notes: shareNotes(notes, share.id, share.items), projectCall: call.id },
  );

/** The first route. Shares are written only while absent, and each first share reuses the call id, so two PCs converge on one set. A failure shows as the routing request's. */
export const routeCall = (
  registry: AtomRegistry.AtomRegistry,
  project: CallProject,
  call: Pick<CallEvent, "id" | "title">,
  notes: ProjectCallNotes,
) =>
  track(registry, notesRequestKey(PROJECT_DIR, call.id), async () => {
    const boards = await unarchivedBoards(
      boardEngine(registry, project.environmentId).files,
      project.workspaceRoot,
    );
    const plan = planShares(
      notes,
      boards.map((listed) => listed.folder),
    );
    const at = new Date().toISOString();
    const store = await changeCall(registry, project, call.id, (saved) =>
      saved.shares !== undefined
        ? saved
        : { ...saved, shares: plan.shares.map((share) => ({ ...share, id: call.id, at })) },
    );
    const shares = store.calls.find((saved) => saved.id === call.id)?.shares ?? [];
    for (const share of shares.filter((saved) => saved.id === call.id)) {
      await deliverShare(registry, project, call, share, notes);
    }
    return outcome(null);
  });

/** Each board's ticket keys, for Send to…. A board whose `tickets.json` is missing, broken, or past the read cap has none. */
export async function readTicketKeys(
  registry: AtomRegistry.AtomRegistry,
  project: CallProject,
  folders: ReadonlyArray<string>,
) {
  const { files } = boardEngine(registry, project.environmentId);
  const keyed = [];
  for (const folder of folders) {
    const text = await nullIfTooLarge(
      files.read(project.workspaceRoot, `${BOARDS_DIR}/${folder}/tickets.json`),
    );
    const parsed = text === null ? null : parseTickets(text);
    const keys =
      parsed !== null && Result.isSuccess(parsed) ? parsed.success.map((ticket) => ticket.key) : [];
    keyed.push({ folder, keys: new Set(keys) });
  }
  return keyed;
}

/** Places or re-routes items as a new share with a fresh id. The board they were on keeps what it filed. Resolves to the failure text, or null. */
export async function sendItems(
  registry: AtomRegistry.AtomRegistry,
  project: CallProject,
  call: Pick<CallEvent, "id" | "title">,
  items: ReadonlyArray<ItemRef>,
  board: string,
  notes: ProjectCallNotes,
): Promise<string | null> {
  const share: Share = { id: newId(), board, items, at: new Date().toISOString() };
  try {
    await changeCall(registry, project, call.id, (saved) => ({
      ...saved,
      shares: [...(saved.shares ?? []), share],
    }));
  } catch (cause) {
    return errorText(cause);
  }
  await deliverShare(registry, project, call, share, notes);
  return null;
}

type RouterNotes =
  | { readonly kind: "missing" }
  | { readonly kind: "invalid"; readonly message: string }
  | { readonly kind: "ok"; readonly notes: ProjectCallNotes };

const ROUTER_POLL_MS = 15_000;
/** Stands in for `routerNotesAtom` before anyone asked for a route, so nothing polls. */
export const NO_ROUTER_NOTES = Atom.make<RouterNotes | undefined>({ kind: "missing" }).pipe(
  Atom.withLabel("call-router-notes:none"),
);
const decodeRouterKey = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.String])),
);
export const routerNotesKey = (project: CallProject, callId: string) =>
  JSON.stringify([project.environmentId, project.workspaceRoot, callId]);

/**
 * The `call-router` agent's `notes.json` for one project call, by `routerNotesKey`. It reads the
 * file every 15 s until it parses, since the router writes it once. Undefined until the first read.
 */
export const routerNotesAtom = Atom.family((key: string) =>
  Atom.make<RouterNotes | undefined>((get) => {
    const [environmentId, workspaceRoot, callId] = decodeRouterKey(key);
    const { files } = boardEngine(get.registry, EnvironmentId.make(environmentId));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const read = async () => {
      const next: RouterNotes = await files.read(workspaceRoot, projectNotesPath(callId)).then(
        (text) => {
          if (!text) return { kind: "missing" };
          const parsed = parseProjectCallNotes(text);
          return Result.isSuccess(parsed)
            ? { kind: "ok", notes: parsed.success }
            : { kind: "invalid", message: parsed.failure };
        },
        (cause): RouterNotes => ({ kind: "invalid", message: errorText(cause) }),
      );
      if (stopped) return;
      const before = Option.getOrUndefined(get.self<RouterNotes | undefined>());
      if (JSON.stringify(next) !== JSON.stringify(before)) get.setSelf(next);
      if (next.kind !== "ok") timer = setTimeout(() => void read(), ROUTER_POLL_MS);
    };
    void read();
    get.addFinalizer(() => {
      stopped = true;
      clearTimeout(timer);
    });
    return Option.getOrUndefined(get.self<RouterNotes | undefined>());
  }).pipe(Atom.withLabel(`call-router-notes:${key}`)),
);
