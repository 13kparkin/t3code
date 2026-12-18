import { baseInstanceId } from "@agent-board/app/domain/orchestratorInstanceId";
import { useAtomValue } from "@effect/atom-react";

import { serverEnvironment } from "../connection/engine";
import { familyThreadsAtom } from "./family";
import type { BoardChoice } from "./files";

/** The driver of the orchestrator's provider, or null until its thread and the engine's providers load. */
export function useOrchestratorDriver({ project, listed }: BoardChoice): string | null {
  const { environmentId } = project;
  const rootId = listed.ok ? listed.board.orchestratorThreadId : null;
  const threads = useAtomValue(familyThreadsAtom(environmentId));
  const providers = useAtomValue(serverEnvironment.configValueAtom(environmentId))?.providers;
  const instanceId = threads?.find((thread) => thread.id === rootId)?.providerInstanceId;
  if (instanceId === undefined) return null;
  const base = baseInstanceId(instanceId);
  return providers?.find((provider) => provider.instanceId === base)?.driver ?? null;
}
