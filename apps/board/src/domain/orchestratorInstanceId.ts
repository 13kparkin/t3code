const PREFIX = "board-orchestrator-";
const AGENTS_PREFIX = "board-agents-";

/** The engine's provider instance that carries the standing rules for orchestrators on `baseId`'s account. */
export const orchestratorInstanceId = (baseId: string) => `${PREFIX}${baseId}`;

/** The engine's provider instance the children of those orchestrators run on. */
export const agentsInstanceId = (baseId: string) => `${AGENTS_PREFIX}${baseId}`;

export const isOrchestratorInstance = (instanceId: string) => instanceId.startsWith(PREFIX);

/** An instance the board made and the user never picks. */
export const isBoardInstance = (instanceId: string) =>
  isOrchestratorInstance(instanceId) || instanceId.startsWith(AGENTS_PREFIX);

/** The instance an orchestrator instance copies, which is the one the user picks. */
export const baseInstanceId = (instanceId: string) =>
  isOrchestratorInstance(instanceId) ? instanceId.slice(PREFIX.length) : instanceId;
