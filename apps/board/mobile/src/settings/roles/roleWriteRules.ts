import {
  type Board,
  type RoleOverride,
  withAntigravityProject,
} from "@agent-board/app/domain/board";
import { agentsInstanceId } from "@agent-board/app/domain/orchestratorInstanceId";
import type { SettingChangeWrite } from "@agent-board/app/domain/settingChange";
import type { RoleContext } from "@agent-board/app/orchestrator/boardRoles";
import type { ServerSettings } from "@t3tools/contracts";

const boardQueues = new Map<string, Promise<unknown>>();

/**
 * Serializes writes per board in FIFO order without dropping queued jobs when two picks happen
 * back to back. Different boards proceed independently.
 */
export function serializePerBoard<T>(boardKey: string, task: () => Promise<T>): Promise<T> {
  const previous = boardQueues.get(boardKey) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  boardQueues.set(boardKey, next);
  return next.finally(() => {
    if (boardQueues.get(boardKey) === next) boardQueues.delete(boardKey);
  });
}

/** Warns when a board has not yet received the desktop's all-boards `roleDefaults` copy. */
export const missingRoleDefaultsWarning = (board: {
  readonly roleDefaults?: Readonly<Record<string, RoleOverride>> | undefined;
}): string | null =>
  board.roleDefaults === undefined
    ? "This board has no all-boards role defaults copy from desktop yet. Save once on desktop if you expect shared defaults here."
    : null;

/** Checks if a role pick needs a Claude `agents` copy that only the desktop Electron app can create. */
export function missingAgentsInstanceProblem(
  target: RoleOverride | null,
  context: RoleContext,
  settings: Pick<ServerSettings, "providerInstances">,
): string | null {
  if (target === null) return null;
  const instanceId = target.instanceId ?? context.boardInstanceId;
  if (instanceId === null || context.drivers[instanceId] !== "claudeAgent") return null;
  const copyId = agentsInstanceId(instanceId);
  return Object.hasOwn(settings.providerInstances, copyId)
    ? null
    : "Pick this model on the desktop once. It sets up the agents copy this role runs in.";
}

export type PhoneBoardSettingWrite = Exclude<
  Extract<SettingChangeWrite, { readonly scope: "board" }>,
  { readonly key: "roleTarget" | "autoRouting" }
>;

export function applyBoardSettingWrite(board: Board, allowed: PhoneBoardSettingWrite): Board {
  switch (allowed.key) {
    case "builderCap":
      return { ...board, builderCap: allowed.value };
    case "preferCloud":
      return { ...board, preferCloud: allowed.value };
    case "cloudBuilderCap":
      return { ...board, cloudBuilderCap: allowed.value };
    case "antigravityProject":
      return withAntigravityProject(board, allowed.value);
    case "reviewTemplate": {
      if (allowed.value === null) {
        const { reviewTemplate: _cleared, ...rest } = board;
        return rest;
      }
      return { ...board, reviewTemplate: allowed.value };
    }
  }
}
