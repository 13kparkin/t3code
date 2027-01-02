import {
  runStopSupervisor,
  type StopSupervisorResult,
  supervisorStuckMessage,
  userStoppedKey,
} from "@agent-board/app/domain/supervisorStatus";
import { isThreadWorking } from "@agent-board/app/domain/threadWork";
import type { AgentView, CloudAgentView, ThreadAgentView } from "@agent-board/app/state/boardModel";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { type EnvironmentId, ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";

import { serverEnvironment } from "../connection/engine";
import { forYouEngine, stopTurn } from "../state/threads";
import { familyThreadsAtom } from "./family";

export const phoneUserStoppedAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("phone-user-stopped-supervisors"),
);

export const phoneStopResultByTicketAtom = Atom.make<ReadonlyMap<string, StopSupervisorResult>>(
  new Map(),
).pipe(Atom.keepAlive, Atom.withLabel("phone-supervisor-stop-results"));

export async function stopSupervisorOnPhone(
  registry: AtomRegistry.AtomRegistry,
  params: {
    readonly environmentId: EnvironmentId;
    readonly orchestratorThreadId: string | null;
    readonly ticketKey: string;
    readonly supervisor: Pick<ThreadAgentView, "threadId" | "latestRunId">;
    readonly agents: ReadonlyArray<AgentView>;
  },
): Promise<StopSupervisorResult> {
  const { environmentId, orchestratorThreadId, ticketKey, supervisor, agents } = params;
  const initialLocalChildren = agents
    .filter(
      (agent): agent is ThreadAgentView =>
        agent.source === "thread" &&
        agent.threadId !== supervisor.threadId &&
        agent.parentThreadId === supervisor.threadId &&
        (agent.runState === "working" || agent.runState === "waiting"),
    )
    .map((agent) => ({ threadId: agent.threadId, role: agent.role }));
  const liveCloudRuns = agents
    .filter(
      (agent): agent is CloudAgentView =>
        agent.source === "cloud" &&
        (agent.run.state === "starting" || agent.run.state === "running") &&
        (agent.parentThreadId === supervisor.threadId || agent.parentThreadId === null),
    )
    .map((agent) => agent.run);

  const result = await runStopSupervisor(
    {
      stopThread: async (threadId) => {
        const failure = await stopTurn(registry, environmentId, ThreadId.make(threadId));
        if (failure !== null) throw new Error(failure);
      },
      listLiveChildren: async (supervisorThreadId) => {
        const threads = registry.get(familyThreadsAtom(environmentId)) ?? [];
        return threads
          .filter(
            (row) => row.lineage.parentThreadId === supervisorThreadId && isThreadWorking(row),
          )
          .map((row) => ({ threadId: row.id, role: row.title }));
      },
      listScheduledTasks: async (threadIds) => {
        const live = registry.get(
          serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
        );
        const tasks = AsyncResult.getOrElse(live, () => null)?.tasks ?? [];
        return tasks
          .filter((task) => task.threadId !== null && threadIds.has(task.threadId))
          .map((task) => task.id);
      },
      deleteScheduledTask: async (taskId) => {
        await runAtomCommand(
          registry,
          serverEnvironment.deleteScheduledTask,
          { environmentId, input: { id: ScheduledTaskId.make(taskId) } },
          { reportFailure: false },
        );
      },
      markUserStopped: (threadId, latestRunId) => {
        const key = userStoppedKey(threadId, latestRunId);
        registry.update(phoneUserStoppedAtom, (current) => {
          if (current.has(key)) return current;
          const next = new Set(current);
          next.add(key);
          return next;
        });
      },
      ...(orchestratorThreadId === null
        ? {}
        : {
            notifyOrchestrator: (message) =>
              forYouEngine(registry, environmentId, orchestratorThreadId).message(
                async () => message,
              ),
          }),
    },
    {
      ticketKey,
      supervisorThreadId: supervisor.threadId,
      latestRunId: supervisor.latestRunId,
      initialLocalChildren,
      liveCloudRuns,
    },
  );

  registry.update(phoneStopResultByTicketAtom, (current) => {
    const next = new Map(current);
    next.set(ticketKey, result);
    return next;
  });
  return result;
}

export async function resumeSupervisorOnPhone(
  registry: AtomRegistry.AtomRegistry,
  params: {
    readonly environmentId: EnvironmentId;
    readonly orchestratorThreadId: string | null;
    readonly ticketKey: string;
    readonly threadId: string;
    readonly reason: string;
  },
): Promise<string | null> {
  if (params.orchestratorThreadId === null) return "Start this board's orchestrator first.";
  registry.update(phoneStopResultByTicketAtom, (current) => {
    if (!current.has(params.ticketKey)) return current;
    const next = new Map(current);
    next.delete(params.ticketKey);
    return next;
  });
  return forYouEngine(registry, params.environmentId, params.orchestratorThreadId).message(
    async () =>
      supervisorStuckMessage({
        ticketKey: params.ticketKey,
        threadId: params.threadId,
        reason: params.reason,
      }),
  );
}
