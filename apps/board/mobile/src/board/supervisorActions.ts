import {
  type Board,
  BOARD_FILE,
  BOARDS_DIR,
  parseBoardForLoad,
  serializeBoard,
  stoppedSupervisorsMap,
  withStoppedSupervisor,
} from "@agent-board/app/domain/board";
import {
  mergeStoppedMaps,
  runStopSupervisor,
  STOP_IN_FLIGHT,
  stopResultKey,
  type StopSupervisorResult,
  supervisorStuckMessage,
  withSessionStop,
} from "@agent-board/app/domain/supervisorStatus";
import {
  type AgentView,
  liveDescendantThreads,
  supervisorStopTarget,
  supervisorThreadOf,
  type ThreadAgentView,
  type TicketView,
} from "@agent-board/app/state/boardModel";
import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";

import {
  commandError,
  engineFiles,
  serverEnvironment,
  writeEngineFile,
} from "../connection/engine";
import { connectionAtomRuntime } from "../connection/runtime";
import { forYouEngine, stopTurn } from "../state/threads";
import type { ShownBoard } from "./BoardFrame";
import { boardQueueKey, serializePerBoard } from "./boardWrites";
import { showWhileSaving } from "./files";

const getThreadFamilyCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "phone:thread:family",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadFamily,
});

export const phoneStopResultByTicketAtom = Atom.make<ReadonlyMap<string, StopSupervisorResult>>(
  new Map(),
).pipe(Atom.keepAlive, Atom.withLabel("phone-supervisor-stop-results"));

/** In-flight or unsaved stops per boardKey -> threadId -> runId (`"*"` while stopping). */
export const phoneSessionStoppedAtom = Atom.make<ReadonlyMap<string, ReadonlyMap<string, string>>>(
  new Map(),
).pipe(Atom.keepAlive, Atom.withLabel("phone-supervisor-session-stopped"));

const setPhoneSessionStopped = (
  registry: AtomRegistry.AtomRegistry,
  boardKey: string,
  threadId: string,
  runId: string | null,
) =>
  registry.update(phoneSessionStoppedAtom, (current) =>
    withSessionStop(current, boardKey, threadId, runId),
  );

export const mergePhoneStopped = (
  board: Board,
  session: ReadonlyMap<string, ReadonlyMap<string, string>>,
  boardKey: string,
): ReadonlyMap<string, string> =>
  mergeStoppedMaps(stoppedSupervisorsMap(board), session.get(boardKey));

export function findSupervisorTicketForThread(
  lanes: Readonly<Record<string, ReadonlyArray<TicketView>>>,
  threadId: string,
): { readonly view: TicketView; readonly supervisor: ThreadAgentView } | null {
  for (const views of Object.values(lanes)) {
    for (const view of views) {
      const supervisor = supervisorThreadOf(view.agents);
      if (supervisor !== null && supervisor.threadId === threadId) {
        return { view, supervisor };
      }
    }
  }
  return null;
}

async function savePhoneStoppedSupervisor(
  registry: AtomRegistry.AtomRegistry,
  choice: ShownBoard,
  threadId: string,
  runId: string | null,
): Promise<string | null> {
  const { environmentId, workspaceRoot: cwd } = choice.project;
  const relativePath = `${BOARDS_DIR}/${choice.listed.folder}/${BOARD_FILE}`;
  const apply = (board: Board): Board => withStoppedSupervisor(board, threadId, runId);
  setPhoneSessionStopped(registry, choice.key, threadId, runId);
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
    if (runId !== STOP_IN_FLIGHT) setPhoneSessionStopped(registry, choice.key, threadId, null);
    return null;
  } catch (failure) {
    const reason = failure instanceof Error ? failure.message : String(failure);
    return `Could not save stop state to board.json: ${reason}`;
  }
}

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
  const { environmentId } = choice.project;
  const orchestratorThreadId = choice.listed.board.orchestratorThreadId;
  const target = supervisorStopTarget(ticketKey, supervisor, agents);

  const result = await runStopSupervisor(
    {
      stopThread: async (threadId) => {
        const failure = await stopTurn(registry, environmentId, ThreadId.make(threadId));
        if (failure !== null) throw new Error(failure);
      },
      listLiveChildren: async (supervisorThreadId) => {
        const rootThreadId = orchestratorThreadId ?? supervisorThreadId;
        const response = await runAtomCommand(
          registry,
          getThreadFamilyCommand,
          { environmentId, input: { threadId: ThreadId.make(rootThreadId) } },
          { reportFailure: false },
        );
        if (response._tag === "Failure") throw commandError(response);
        return {
          children: liveDescendantThreads(response.value.threads, supervisorThreadId),
          supervisorLatestRunId:
            response.value.threads.find((row) => row.id === supervisorThreadId)?.latestRunId ??
            null,
        };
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
      markUserStopped: (threadId, runId) =>
        savePhoneStoppedSupervisor(registry, choice, threadId, runId),
      ...(orchestratorThreadId === null
        ? {}
        : {
            notifyOrchestrator: (message) =>
              forYouEngine(registry, environmentId, orchestratorThreadId).message(
                async () => message,
              ),
          }),
    },
    target,
  );

  registry.update(phoneStopResultByTicketAtom, (current) => {
    const next = new Map(current);
    next.set(stopResultKey(choice.key, ticketKey), result);
    return next;
  });
  return result;
}

export async function resumeSupervisorOnPhone(
  registry: AtomRegistry.AtomRegistry,
  params: {
    readonly choice: ShownBoard;
    readonly ticketKey: string;
    readonly threadId: string;
    readonly reason: string;
  },
): Promise<string | null> {
  const orchestratorThreadId = params.choice.listed.board.orchestratorThreadId;
  if (orchestratorThreadId === null) return "Start this board's orchestrator first.";
  const key = stopResultKey(params.choice.key, params.ticketKey);
  registry.update(phoneStopResultByTicketAtom, (current) => {
    if (!current.has(key)) return current;
    const next = new Map(current);
    next.delete(key);
    return next;
  });
  await savePhoneStoppedSupervisor(registry, params.choice, params.threadId, null);
  return forYouEngine(registry, params.choice.project.environmentId, orchestratorThreadId).message(
    async () =>
      supervisorStuckMessage({
        ticketKey: params.ticketKey,
        threadId: params.threadId,
        reason: params.reason,
      }),
  );
}
