import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { AtomRegistry } from "effect/reactivity";

import {
  editOverlay,
  type Edits,
  type Overlay,
  type Pulled,
  pullOverlay,
  unlinkOverlay,
} from "../domain/ticketOverlay";
import { changeOverlay } from "./ticketOverlayFiles";
import { boardEngine } from "../state/boards";
import { boardStoreAtom } from "../state/orchestrator";

type DetailsProject = Pick<EnvironmentProject, "id" | "environmentId" | "workspaceRoot">;

async function save(
  registry: AtomRegistry.AtomRegistry,
  project: DetailsProject,
  folder: string,
  change: (overlay: Overlay) => Overlay,
): Promise<string | null> {
  try {
    await changeOverlay(
      boardEngine(registry, project.environmentId).files,
      project.workspaceRoot,
      folder,
      change,
    );
    return null;
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  } finally {
    registry.refresh(boardStoreAtom(`${project.id}/${folder}`));
  }
}

export const editTicket = (
  registry: AtomRegistry.AtomRegistry,
  project: DetailsProject,
  folder: string,
  ticketKey: string,
  patch: Edits,
) => save(registry, project, folder, (overlay) => editOverlay(overlay, ticketKey, patch));

export const unlinkTicket = (
  registry: AtomRegistry.AtomRegistry,
  project: DetailsProject,
  folder: string,
  ticketKey: string,
) => save(registry, project, folder, (overlay) => unlinkOverlay(overlay, ticketKey));

export const savePulled = (
  registry: AtomRegistry.AtomRegistry,
  project: DetailsProject,
  folder: string,
  ticketKey: string,
  pulled: Pulled,
) => save(registry, project, folder, (overlay) => pullOverlay(overlay, ticketKey, pulled));
