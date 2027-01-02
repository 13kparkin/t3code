import {
  type Board,
  BOARD_FILE,
  BOARDS_DIR,
  parseBoardForLoad,
  serializeBoard,
  withStoppedSupervisor,
} from "@agent-board/app/domain/board";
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

import { engineFiles, serverEnvironment, writeEngineFile } from "../connection/engine";
import { forYouEngine, stopTurn } from "../state/threads";
import type { ShownBoard } from "./BoardFrame";
import { boardQueueKey, serializePerBoard } from "./boardWrites";
import { familyThreadsAtom } from "./family";
import { showWhileSaving } from "./files";

export const phoneStopResultByTicketAtom = Atom.make<ReadonlyMap<string, StopSupervisorResult>>(
  new Map(),
).pipe(Atom.keepAlive, Atom.withLabel("phone-supervisor-stop-results"));

export async function stopSupervisorOnPhone(
  registry: AtomRegistry.AtomRegistry,
  params: {
    readonly choice: ShownBoard;
    readonly ticketKey: string;
    readonly supervisor: Pick<ThreadAgentView, "threadId" | "latestRunId">;
    readonly agents: ReadonlyArray<AgentView>;
  },
): Promise<StopSupervisorResult> {
  const { choice, ticketKey, supervisor, agents } = params;
  const { environmentId, workspaceRoot: cwd } = choice.project;
  const orchestratorThreadId = choice.listed.board.orchestratorThreadId;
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
      markUserStopped: async (threadId, latestRunId) => {
        const key = userStoppedKey(threadId, latestRunId);
        const relativePath = `${BOARDS_DIR}/${choice.listed.folder}/${BOARD_FILE}`;
        const apply = (board: Board): Board => withStoppedSupervisor(board, key);
        const save = async () => {
          const text = await engineFiles(registry, environmentId).read(cwd, relativePath);
          const loaded = parseBoardForLoad(text ?? "");
          if (!loaded.ok) throw new Error(loaded.issue.message);
          const contents = serializeBoard(apply(loaded.board));
          await writeEngineFile(registry, environmentId, { cwd, relativePath, contents });
          return contents;
        };
        try {
          await showWhileSaving(registry, choice, apply, () =>
            serializePerBoard(
              boardQueueKey({ project: choice.project, folder: choice.listed.folder }),
              save,
            ),
          );
          return null;
        } catch (failure) {
          const reason = failure instanceof Error ? failure.message : String(failure);
          return `Could not save stop state to board.json: ${reason}`;
        }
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
