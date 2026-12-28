import { CommandId, type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { ProjectListEntriesError } from "@t3tools/contracts/project";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  type AtomCommandResult,
  createEnvironmentRpcCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import {
  archiveBoard,
  type BoardThreads,
  type FamilyThread,
  restoreBoard,
} from "../store/boardArchive";
import { createBoard, listBoards, type ProjectFiles, type ValidBoard } from "../store/boardFiles";
import { type LocalState, localStateField } from "../store/localState";
import { ticketChoiceAtom } from "../browser/panel";
import { closeAgentPanel } from "../board/agentPanel";
import { pushRecentBoard } from "../navigation/recentBoards";
import { closePage, showBoard } from "./filesView";
import type { ListedBoard } from "../domain/board";
import { fileText } from "../domain/storeRead";
import {
  EMPTY_PROJECT,
  parseProjectStore,
  PROJECT_FILE,
  type ProjectStore,
} from "../domain/projectCalls";
import { isThreadWorking } from "../domain/threadWork";
import { failureText } from "../settings/failureText";
import { engineConnectionAtom, environmentProjects, projectEnvironment } from "./projects";

const listEntries = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "board:project:list-entries",
  tag: WS_METHODS.projectsListEntries,
});
const readFile = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "board:project:read-file",
  tag: WS_METHODS.projectsReadFile,
});
const dispatch = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "board:thread:dispatch",
  tag: ORCHESTRATION_V2_WS_METHODS.dispatchCommand,
});
const threadFamily = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "board:thread:family",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadFamily,
});
const archivedSnapshot = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "board:thread:archived-snapshot",
  tag: ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot,
});

// Ids are minted in event handlers, outside any Effect.
export const newId = () => crypto.randomUUID();

const isProjectListEntriesError = Schema.is(ProjectListEntriesError);

type Shell = Pick<
  OrchestrationV2ThreadShell,
  "id" | "status" | "lineage" | "activityRunStatus" | "pendingBackgroundTasks"
>;

export const familyThread = (shell: Shell): FamilyThread => ({
  id: shell.id,
  working: isThreadWorking(shell),
  isRoot: shell.id === shell.lineage.rootThreadId,
});

/** The engine calls the board's files and threads go through, as the store layer's ports. */
export function boardEngine(registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) {
  const run = async <A, E>(pending: Promise<AtomCommandResult<A, E>>): Promise<A> => {
    const settled = await pending;
    if (settled._tag === "Success") return settled.value;
    throw new Error(failureText(settled));
  };
  const send = (type: "thread.stop" | "thread.archive" | "thread.unarchive", id: string) =>
    run(
      runAtomCommand(
        registry,
        dispatch,
        {
          environmentId,
          input:
            type === "thread.stop"
              ? {
                  type,
                  commandId: CommandId.make(newId()),
                  threadId: ThreadId.make(id),
                  stopDelegatedTasks: true,
                }
              : { type, commandId: CommandId.make(newId()), threadId: ThreadId.make(id) },
        },
        { reportFailure: false },
      ),
    ).then(() => undefined);

  const files: ProjectFiles = {
    list: async (cwd, directoryPath) => {
      const result = await runAtomCommand(
        registry,
        listEntries,
        { environmentId, input: { cwd, directoryPath } },
        { reportFailure: false },
      );
      if (result._tag === "Success") return result.value.entries;
      const failure = squashAtomCommandFailure(result);
      if (isProjectListEntriesError(failure) && failure.failure === "directory_list_failed") {
        return null;
      }
      throw new Error(failureText(result));
    },
    read: async (cwd, relativePath) => {
      const result = await run(
        runAtomCommand(
          registry,
          readFile,
          { environmentId, input: { cwd, relativePath, allowMissing: true } },
          { reportFailure: false },
        ),
      );
      return fileText(relativePath, result);
    },
    write: (cwd, relativePath, contents) =>
      run(
        runAtomCommand(
          registry,
          projectEnvironment.writeFile,
          { environmentId, input: { cwd, relativePath, contents } },
          { reportFailure: false },
        ),
      ).then(() => undefined),
  };

  const threads: BoardThreads = {
    stop: (id) => send("thread.stop", id),
    archive: (id) => send("thread.archive", id),
    unarchive: (id) => send("thread.unarchive", id),
    activeFamily: async (id) =>
      (
        await run(
          runAtomCommand(
            registry,
            threadFamily,
            { environmentId, input: { threadId: ThreadId.make(id) } },
            { reportFailure: false },
          ),
        )
      ).threads.map(familyThread),
    archivedFamily: async (id) =>
      (
        await run(
          runAtomCommand(
            registry,
            archivedSnapshot,
            { environmentId, input: {} },
            { reportFailure: false },
          ),
        )
      ).threads
        .filter((shell) => shell.lineage.rootThreadId === id)
        .map(familyThread),
  };

  return { files, threads, run };
}

export type ProjectBoards =
  | { readonly status: "loading" }
  | { readonly status: "failed"; readonly message: string }
  | {
      readonly status: "ready";
      readonly boards: ReadonlyArray<ListedBoard>;
      /** `.agentboard/_project/project.json`, empty when missing or broken. */
      readonly project: ProjectStore;
      /** Why `project.json` did not parse. Its calls hide, and app writes refuse to replace it. */
      readonly projectIssue: string | null;
    };

const LOADING: ProjectBoards = { status: "loading" };

// A read before the engine answers fails, and the list would keep that failure.
const engineConnectedAtom = Atom.make(
  (get) => get(engineConnectionAtom).state.phase === "connected",
).pipe(Atom.withLabel("engine-connected"));

/** A project by id, once the shell snapshot lists it. Readers recompute only when this project changes. */
export const boardProjectAtom = Atom.family((projectId: string) =>
  Atom.make((get) =>
    get(environmentProjects.projectsAtom).find((entry) => entry.id === projectId),
  ).pipe(Atom.withLabel(`board-project:${projectId}`)),
);

/**
 * The boards each project lists, by project id. A project's `.agentboard` folder is read when its
 * row opens and again on `registry.refresh`, and the last list stays up while it reads.
 */
export const projectBoardsAtom = Atom.family((projectId: string) =>
  Atom.make<ProjectBoards>((get) => {
    const project = get(boardProjectAtom(projectId));
    if (get(engineConnectedAtom) && project !== undefined) {
      // A dev build's seeded projects point at the developer's live checkout, so it lists read-only.
      const { files } = boardEngine(get.registry, project.environmentId);
      Promise.all([
        listBoards(files, project.workspaceRoot, !import.meta.env.DEV),
        files.read(project.workspaceRoot, PROJECT_FILE).then(parseProjectStore),
      ])
        .then(
          ([boards, store]): ProjectBoards => ({
            status: "ready",
            boards,
            project: Result.getOrElse(store, () => EMPTY_PROJECT),
            projectIssue: Result.isFailure(store) ? store.failure : null,
          }),
          (error): ProjectBoards => ({
            status: "failed",
            message: error instanceof Error ? error.message : String(error),
          }),
        )
        .then((result) => get.setSelf(result));
    }
    return Option.getOrElse(get.self<ProjectBoards>(), () => LOADING);
  }).pipe(Atom.withLabel(`project-boards:${projectId}`)),
);

const lastOpenedBoard = localStateField("lastOpenedBoard");
/** The board the user last opened, which the sidebar marks. The saved choice replaces null on launch. */
export const lastOpenedBoardAtom = lastOpenedBoard.atom;

type BoardProject = Pick<EnvironmentProject, "id" | "environmentId" | "workspaceRoot">;

export async function addBoard(
  registry: AtomRegistry.AtomRegistry,
  project: BoardProject,
  name: string,
): Promise<ValidBoard> {
  const created = await createBoard(
    boardEngine(registry, project.environmentId).files,
    project.workspaceRoot,
    {
      id: newId(),
      projectId: project.id,
      name,
      createdAt: new Date().toISOString(),
    },
  );
  registry.refresh(projectBoardsAtom(project.id));
  return created;
}

export async function setBoardArchived(
  registry: AtomRegistry.AtomRegistry,
  project: BoardProject,
  listed: ValidBoard,
  archived: boolean,
) {
  const { files, threads } = boardEngine(registry, project.environmentId);
  const target = { cwd: project.workspaceRoot, folder: listed.folder, board: listed.board };
  try {
    if (archived) {
      await archiveBoard(files, threads, target, {
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      });
    } else {
      await restoreBoard(files, threads, target);
    }
  } finally {
    registry.refresh(projectBoardsAtom(project.id));
  }
}

export function openBoard(
  registry: AtomRegistry.AtomRegistry,
  opened: NonNullable<LocalState["lastOpenedBoard"]>,
  options?: { readonly recordRecent?: boolean },
) {
  const before = registry.get(lastOpenedBoardAtom);
  if (before?.projectId !== opened.projectId || before.folder !== opened.folder) {
    registry.set(ticketChoiceAtom, null);
    closePage(registry, "ticket");
    closePage(registry, "card");
    closeAgentPanel(registry);
  }
  if (options?.recordRecent !== false) {
    pushRecentBoard(registry, { projectId: opened.projectId, folder: opened.folder });
  }
  const saved = lastOpenedBoard.change(registry, () => opened);
  showBoard(registry);
  return saved;
}
