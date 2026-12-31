import { type RoleOverride } from "@agent-board/app/domain/board";
import { agentsInstanceId } from "@agent-board/app/domain/orchestratorInstanceId";
import type { RoleContext } from "@agent-board/app/orchestrator/boardRoles";
import type { ServerSettings } from "@t3tools/contracts/settings";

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
