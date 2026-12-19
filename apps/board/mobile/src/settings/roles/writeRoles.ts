import {
  BOARD_FILE,
  type Board,
  BOARDS_DIR,
  effectiveAutoRouting,
  parseBoard,
  type RoleOverride,
  serializeBoard,
  withRoleTarget,
} from "@agent-board/app/domain/board";
import { REGISTRY_FILE } from "@agent-board/app/domain/roleRegistry";
import {
  type AnySettingChangeWrite,
  describeSettingChange,
  isRejectedSettingWrite,
} from "@agent-board/app/domain/settingChange";
import { parseTickets } from "@agent-board/app/domain/ticket";
import {
  boardRegistryText,
  parseRegistryDescriptions,
  type RoleContext,
  rolesWithDescriptions,
  roleTargetProblem,
} from "@agent-board/app/orchestrator/boardRoles";
import { RoutingComposition } from "@agent-board/app/routing";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { ServerProvider, ServerSettings } from "@t3tools/contracts";
import * as Result from "effect/Result";
import type { AtomRegistry } from "effect/reactivity";

import { boardListAtom } from "../../board/files";
import { engineFiles, writeEngineFile } from "../../connection/engine";
import {
  missingAgentsInstanceProblem,
  missingRoleDefaultsWarning,
  serializePerBoard,
} from "./roleWriteRules";

export { missingAgentsInstanceProblem, missingRoleDefaultsWarning, serializePerBoard };

export function saveBoardRole(
  registry: AtomRegistry.AtomRegistry,
  boardRef: { readonly project: EnvironmentProject; readonly folder: string },
  role: string,
  target: RoleOverride | null,
  context: RoleContext,
  settings: ServerSettings,
): Promise<string | null> {
  const boardKey = `${boardRef.project.environmentId}:${boardRef.project.id}/${boardRef.folder}`;
  return serializePerBoard(boardKey, async () => {
    const problem = roleTargetProblem(role, target, context);
    if (problem !== null) return problem;
    const missingCopy = missingAgentsInstanceProblem(target, context, settings);
    if (missingCopy !== null) return missingCopy;

    const { environmentId, workspaceRoot } = boardRef.project;
    const boardPath = `${BOARDS_DIR}/${boardRef.folder}/${BOARD_FILE}`;
    const registryPath = `${BOARDS_DIR}/${boardRef.folder}/roles/${REGISTRY_FILE}`;
    const files = engineFiles(registry, environmentId);
    const rawBoard = await files.read(workspaceRoot, boardPath);
    if (rawBoard === null) return "Could not read board.json.";
    const parsed = parseBoard(rawBoard);
    if (Result.isFailure(parsed)) return parsed.failure.message;
    const updatedBoard = withRoleTarget(parsed.success, role, target);
    await writeEngineFile(registry, environmentId, {
      cwd: workspaceRoot,
      relativePath: boardPath,
      contents: serializeBoard(updatedBoard),
    });

    const existingRegistry = await files.read(workspaceRoot, registryPath);
    const roles = rolesWithDescriptions(parseRegistryDescriptions(existingRegistry));
    const nextRegistry = boardRegistryText(updatedBoard, context, roles);
    if (existingRegistry !== nextRegistry) {
      await writeEngineFile(registry, environmentId, {
        cwd: workspaceRoot,
        relativePath: registryPath,
        contents: nextRegistry,
      });
    }
    registry.refresh(boardListAtom);
    return null;
  });
}

const routingComposition = new RoutingComposition();

async function renderAndWriteRegistry(
  registry: AtomRegistry.AtomRegistry,
  boardRef: { readonly project: EnvironmentProject; readonly folder: string },
  updatedBoard: Board,
  context: RoleContext,
  providers: ReadonlyArray<ServerProvider>,
) {
  const { environmentId, workspaceRoot } = boardRef.project;
  const registryPath = `${BOARDS_DIR}/${boardRef.folder}/roles/${REGISTRY_FILE}`;
  const files = engineFiles(registry, environmentId);
  const existingRegistry = await files.read(workspaceRoot, registryPath);
  const roles = rolesWithDescriptions(parseRegistryDescriptions(existingRegistry));

  let nextRegistry: string;
  if (!effectiveAutoRouting(updatedBoard)) {
    nextRegistry = boardRegistryText(updatedBoard, context, roles);
  } else {
    const [ticketsText, preferencesMd] = await Promise.all([
      files.read(workspaceRoot, `${BOARDS_DIR}/${boardRef.folder}/tickets.json`),
      files.read(workspaceRoot, `${BOARDS_DIR}/${boardRef.folder}/preferences.md`),
    ]);
    const parsedTickets = ticketsText === null ? null : parseTickets(ticketsText);
    const tickets =
      parsedTickets !== null && Result.isSuccess(parsedTickets) ? parsedTickets.success : [];
    nextRegistry = routingComposition.service.resolveBoard({
      board: updatedBoard,
      roles,
      context,
      providers,
      tickets,
      preferencesMd,
      livePricing: null,
    }).registryMarkdown;
  }

  if (existingRegistry !== nextRegistry) {
    await writeEngineFile(registry, environmentId, {
      cwd: workspaceRoot,
      relativePath: registryPath,
      contents: nextRegistry,
    });
  }
}

export function saveBoardAutoRouting(
  registry: AtomRegistry.AtomRegistry,
  boardRef: { readonly project: EnvironmentProject; readonly folder: string },
  enabled: boolean | null,
  context: RoleContext,
  providers: ReadonlyArray<ServerProvider>,
): Promise<string | null> {
  const boardKey = `${boardRef.project.environmentId}:${boardRef.project.id}/${boardRef.folder}`;
  return serializePerBoard(boardKey, async () => {
    const { environmentId, workspaceRoot } = boardRef.project;
    const boardPath = `${BOARDS_DIR}/${boardRef.folder}/${BOARD_FILE}`;
    const files = engineFiles(registry, environmentId);
    const rawBoard = await files.read(workspaceRoot, boardPath);
    if (rawBoard === null) return "Could not read board.json.";
    const parsed = parseBoard(rawBoard);
    if (Result.isFailure(parsed)) return parsed.failure.message;
    const updatedBoard: Board =
      enabled === null
        ? (() => {
            const { autoRouting: _cleared, ...rest } = parsed.success;
            return rest;
          })()
        : { ...parsed.success, autoRouting: enabled };
    await writeEngineFile(registry, environmentId, {
      cwd: workspaceRoot,
      relativePath: boardPath,
      contents: serializeBoard(updatedBoard),
    });
    await renderAndWriteRegistry(registry, boardRef, updatedBoard, context, providers);
    registry.refresh(boardListAtom);
    return null;
  });
}

export function applyBoardSettingFromPhone(
  registry: AtomRegistry.AtomRegistry,
  boardRef: { readonly project: EnvironmentProject; readonly folder: string },
  itemId: string,
  write: AnySettingChangeWrite,
  context: RoleContext,
  providers: ReadonlyArray<ServerProvider>,
): Promise<string> {
  const boardKey = `${boardRef.project.environmentId}:${boardRef.project.id}/${boardRef.folder}`;
  return serializePerBoard(boardKey, async () => {
    if (isRejectedSettingWrite(write)) throw new Error(write.rejectionReason);
    if (write.scope !== "board") throw new Error("Approve on desktop (stored in PC settings).");
    const { environmentId, workspaceRoot } = boardRef.project;
    const boardPath = `${BOARDS_DIR}/${boardRef.folder}/${BOARD_FILE}`;
    const files = engineFiles(registry, environmentId);
    const rawBoard = await files.read(workspaceRoot, boardPath);
    if (rawBoard === null) throw new Error("Could not read board.json.");
    const parsed = parseBoard(rawBoard);
    if (Result.isFailure(parsed)) throw new Error(parsed.failure.message);
    if (parsed.success.settingRequests?.[itemId] !== undefined) {
      return parsed.success.settingRequests[itemId];
    }

    let updated: Board = parsed.success;
    switch (write.key) {
      case "builderCap":
        updated = { ...updated, builderCap: write.value };
        break;
      case "preferCloud":
        updated = { ...updated, preferCloud: write.value };
        break;
      case "cloudBuilderCap":
        updated = { ...updated, cloudBuilderCap: write.value };
        break;
      case "reviewTemplate":
        if (write.value === null) {
          const { reviewTemplate: _cleared, ...rest } = updated;
          updated = rest;
        } else {
          updated = { ...updated, reviewTemplate: write.value };
        }
        break;
      case "autoRouting":
        if (write.value === null) {
          const { autoRouting: _cleared, ...rest } = updated;
          updated = rest;
        } else {
          updated = { ...updated, autoRouting: write.value };
        }
        break;
      case "roleTarget": {
        const target =
          write.value.model === null
            ? null
            : {
                ...(write.value.instanceId === undefined
                  ? {}
                  : { instanceId: write.value.instanceId }),
                model: write.value.model,
                ...(write.value.effort === undefined ? {} : { effort: write.value.effort }),
              };
        updated = withRoleTarget(updated, write.value.role, target);
        break;
      }
    }

    const summary = `Applied: ${describeSettingChange(write)}`;
    updated = {
      ...updated,
      settingRequests: { ...updated.settingRequests, [itemId]: summary },
    };
    await writeEngineFile(registry, environmentId, {
      cwd: workspaceRoot,
      relativePath: boardPath,
      contents: serializeBoard(updated),
    });
    if (write.key === "preferCloud" || write.key === "autoRouting" || write.key === "roleTarget") {
      await renderAndWriteRegistry(registry, boardRef, updated, context, providers);
    }
    registry.refresh(boardListAtom);
    return summary;
  });
}
