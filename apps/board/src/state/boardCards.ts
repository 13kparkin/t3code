import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { CommandId } from "@t3tools/contracts/baseSchemas";
import * as Result from "effect/Result";
import type { AtomRegistry } from "effect/reactivity";

import {
  BOARDS_DIR,
  buildersMessage,
  type Board,
  type CallEvent,
  type CardState,
  type FreeAgent,
  normalizeAntigravityProject,
  withCardState,
} from "../domain/board";
import { PROJECT_DIR, type ProjectStore } from "../domain/projectCalls";
import type { PickerValue } from "../domain/picker";
import { modelSelectionOf, orchestratorPreset, pickableInstances } from "../providers/providers";
import {
  changeAntigravityProject,
  changeBoard,
  changeCardState,
  editCall,
  type ProjectFiles,
  putCall,
  markCallRecorded,
  refreshRoles,
  removeCall,
  type ValidBoard,
  withFields,
  withFreeAgent,
} from "../store/boardFiles";
import { boardEngine, newId, projectBoardsAtom, saveBoardChange } from "./boards";
import { launchThread } from "./orchestrator";
import { messageOrchestrator } from "./orchestratorMessage";
import { writeBoardRegistry } from "./roleTargets";
import { engineProvidersAtom } from "./server";

type BoardProject = Pick<EnvironmentProject, "id" | "environmentId" | "workspaceRoot">;

const failureOf = (saving: Promise<unknown>): Promise<string | null> =>
  saving.then(
    () => null,
    (failure) => (failure instanceof Error ? failure.message : String(failure)),
  );

/** Runs one `board.json` or `project.json` change and lists the project again. Resolves to the failure text, or null. */
async function changeBoardFile(
  registry: AtomRegistry.AtomRegistry,
  project: BoardProject,
  change: (files: ProjectFiles) => Promise<Board | ProjectStore>,
): Promise<string | null> {
  try {
    await change(boardEngine(registry, project.environmentId).files);
    return null;
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  } finally {
    registry.refresh(projectBoardsAtom(project.id));
  }
}

export const setCardState = (
  registry: AtomRegistry.AtomRegistry,
  project: BoardProject,
  /** A board folder, or `_project` for a project call. */
  folder: string,
  key: string,
  state: CardState | null,
) =>
  folder === PROJECT_DIR
    ? changeBoardFile(registry, project, (files) =>
        changeCardState(files, project.workspaceRoot, folder, key, state),
      )
    : failureOf(
        saveBoardChange(registry, project, folder, (board) => ({
          ...board,
          ...withCardState(board, key, state),
        })),
      );

export const moveFreeAgent = (
  registry: AtomRegistry.AtomRegistry,
  project: BoardProject,
  listed: ValidBoard,
  agent: FreeAgent,
) => failureOf(saveBoardChange(registry, project, listed.folder, withFreeAgent(agent)));

export const saveCall = (
  registry: AtomRegistry.AtomRegistry,
  project: BoardProject,
  /** A board folder, or `_project` for a project call. */
  folder: string,
  call: CallEvent,
) =>
  changeBoardFile(registry, project, (files) =>
    putCall(files, project.workspaceRoot, folder, call),
  );

/** The call editor's Save, which never adds back a call that left the board. */
export const editSavedCall = (
  registry: AtomRegistry.AtomRegistry,
  project: BoardProject,
  /** A board folder, or `_project` for a project call. */
  folder: string,
  call: CallEvent,
) =>
  changeBoardFile(registry, project, (files) =>
    editCall(files, project.workspaceRoot, folder, call),
  );

export const deleteCall = (
  registry: AtomRegistry.AtomRegistry,
  project: BoardProject,
  /** A board folder, or `_project` for a project call. */
  folder: string,
  id: string,
  judged?: Pick<CallEvent, "start" | "recordedAt">,
) =>
  changeBoardFile(registry, project, (files) =>
    removeCall(files, project.workspaceRoot, folder, id, judged),
  );

/**
 * Saves the switch or a cap, rewrites the registry's `Runs` column when the switch
 * changed, and tells the orchestrator. Resolves to the failure text, or null.
 */
export async function setBoardBuilders(
  registry: AtomRegistry.AtomRegistry,
  project: BoardProject,
  listed: ValidBoard,
  fields: Partial<Pick<Board, "builderCap" | "preferCloud" | "supervisors" | "cloudBuilderCap">>,
): Promise<string | null> {
  const { files } = boardEngine(registry, project.environmentId);
  const failure = await failureOf(
    saveBoardChange(registry, project, listed.folder, withFields(fields)).then(async () => {
      if (fields.supervisors === true) {
        await refreshRoles(files, project.workspaceRoot, listed.folder, { supervisors: true });
      }
      if (fields.preferCloud !== undefined || fields.supervisors !== undefined) {
        await writeBoardRegistry(registry, project, listed.folder);
      }
    }),
  );
  const threadId = listed.board.orchestratorThreadId;
  if (failure !== null || threadId === null) return failure;
  const boardDir = `${project.workspaceRoot}/${BOARDS_DIR}/${listed.folder}`;
  const told = await messageOrchestrator(registry, project.environmentId, threadId, async () =>
    buildersMessage({ ...listed.board, ...fields }, boardDir),
  );
  return told === null ? null : `Saved, but the orchestrator was not told: ${told}`;
}

export async function saveBoardAntigravityProject(
  registry: AtomRegistry.AtomRegistry,
  project: BoardProject,
  folder: string,
  raw: string | null,
): Promise<string | null> {
  const normalized = normalizeAntigravityProject(raw);
  if (Result.isFailure(normalized)) return normalized.failure;
  const { files } = boardEngine(registry, project.environmentId);
  let saved: Board;
  try {
    saved = await changeAntigravityProject(
      files,
      project.workspaceRoot,
      folder,
      normalized.success,
    );
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  } finally {
    registry.refresh(projectBoardsAtom(project.id));
  }
  if (saved.orchestratorThreadId === null) return null;
  const told = await messageOrchestrator(
    registry,
    project.environmentId,
    saved.orchestratorThreadId,
    async () => buildersMessage(saved),
  );
  return told === null ? null : `Saved, but the orchestrator was not told: ${told}`;
}

export const markRecorded = (
  registry: AtomRegistry.AtomRegistry,
  project: BoardProject,
  /** A board folder, or `_project` for a project call. */
  folder: string,
  id: string,
  recordedAt: string,
) =>
  changeBoardFile(registry, project, (files) =>
    markCallRecorded(files, project.workspaceRoot, folder, id, recordedAt),
  );

/**
 * Starts an agent the user talks to directly, on the Settings default's plain instance so no
 * orchestrator rules reach it, and places its card at the canvas point. Its card picks later models.
 */
export const startFreeAgent = (
  registry: AtomRegistry.AtomRegistry,
  project: BoardProject,
  listed: ValidBoard,
  at: { readonly x: number; readonly y: number },
  saved: PickerValue | null,
) =>
  changeBoardFile(registry, project, async (files) => {
    const instances = pickableInstances(registry.get(engineProvidersAtom));
    const modelSelection = modelSelectionOf(instances, orchestratorPreset(instances, saved).value);
    if (modelSelection === null) throw new Error("No provider can start an agent.");
    const { threadId } = await boardEngine(registry, project.environmentId).run(
      runAtomCommand(
        registry,
        launchThread,
        {
          environmentId: project.environmentId,
          input: {
            commandId: CommandId.make(newId()),
            projectId: project.id,
            title: "Agent",
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
          },
        },
        { reportFailure: false },
      ),
    );
    return changeBoard(
      files,
      project.workspaceRoot,
      listed.folder,
      withFreeAgent({ threadId, ...at }),
    );
  });
