import {
  BOARD_FILE,
  BOARDS_DIR,
  parseBoard,
  type RoleOverride,
  serializeBoard,
  withRoleTarget,
} from "@agent-board/app/domain/board";
import { REGISTRY_FILE } from "@agent-board/app/domain/roleRegistry";
import {
  boardRegistryText,
  parseRegistryDescriptions,
  type RoleContext,
  rolesWithDescriptions,
  roleTargetProblem,
} from "@agent-board/app/orchestrator/boardRoles";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { ServerSettings } from "@t3tools/contracts";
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
