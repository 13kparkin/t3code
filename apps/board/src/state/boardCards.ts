import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { CommandId } from "@t3tools/contracts";
import type { AtomRegistry } from "effect/reactivity";

import {
  buildersMessage,
  type Board,
  type CallEvent,
  type CardState,
  type FreeAgent,
} from "../domain/board";
import type { ProjectStore } from "../domain/projectCalls";
import type { PickerValue } from "../domain/picker";
import { modelSelectionOf, orchestratorPreset, pickableInstances } from "../providers/providers";
import {
  changeCardState,
  editCall,
  placeFreeAgent,
  type ProjectFiles,
  putCall,
  markCallRecorded,
  removeCall,
  updateBoard,
  type ValidBoard,
} from "../store/boardFiles";
import { messageOrchestrator } from "../foryou/actions";
import { boardEngine, newId, projectBoardsAtom } from "./boards";
import { launchThread } from "./orchestrator";
import { writeBoardRegistry } from "./roleTargets";
import { engineProvidersAtom } from "./server";

type BoardProject = Pick<EnvironmentProject, "id" | "environmentId" | "workspaceRoot">;

/** Runs one `board.json` change and refreshes the board. Resolves to the failure text, or null. */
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
  changeBoardFile(registry, project, (files) =>
    changeCardState(files, project.workspaceRoot, folder, key, state),
  );

export const moveFreeAgent = (
  registry: AtomRegistry.AtomRegistry,
  project: BoardProject,
  listed: ValidBoard,
  agent: FreeAgent,
) =>
  changeBoardFile(registry, project, (files) =>
    placeFreeAgent(files, project.workspaceRoot, listed.folder, agent),
  );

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
 * Saves the switch, a cap, or the lab repo, rewrites the registry's `Runs` column when the switch
 * changed, and tells the orchestrator. Resolves to the failure text, or null.
 */
export async function setBoardBuilders(
  registry: AtomRegistry.AtomRegistry,
  project: BoardProject,
  listed: ValidBoard,
  fields: Partial<Pick<Board, "builderCap" | "preferCloud" | "cloudBuilderCap">>,
): Promise<string | null> {
  const failure = await changeBoardFile(registry, project, async (files) => {
    const saved = await updateBoard(files, project.workspaceRoot, listed.folder, fields);
    if (fields.preferCloud !== undefined)
      await writeBoardRegistry(registry, project, listed.folder);
    return saved;
  });
  const threadId = listed.board.orchestratorThreadId;
  if (failure !== null || threadId === null) return failure;
  const told = await messageOrchestrator(registry, project.environmentId, threadId, async () =>
    buildersMessage({ ...listed.board, ...fields }),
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
    return placeFreeAgent(files, project.workspaceRoot, listed.folder, { threadId, ...at });
  });
