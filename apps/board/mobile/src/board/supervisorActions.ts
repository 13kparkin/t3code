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
  runStopSupervisor,
  type StopSupervisorResult,
  supervisorStuckMessage,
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
import { type EnvironmentId, ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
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

export const phoneStopResultKey = (boardKey: string, ticketKey: string) =>
  `${boardKey}/${ticketKey}`;

export const phoneStopResultByTicketAtom = Atom.make<ReadonlyMap<string, StopSupervisorResult>>(
  new Map(),
).pipe(Atom.keepAlive, Atom.withLabel("phone-supervisor-stop-results"));

/** In-memory fallback stops per boardKey when saving `board.json` fails. */
export const phoneSessionStoppedAtom = Atom.make<ReadonlyMap<string, ReadonlyMap<string, string>>>(
  new Map(),
).pipe(Atom.keepAlive, Atom.withLabel("phone-supervisor-session-stopped"));

function markPhoneSessionStopped(
  registry: AtomRegistry.AtomRegistry,
  boardKey: string,
  threadId: string,
  stoppedAt: string,
) {
  registry.update(phoneSessionStoppedAtom, (current) => {
    const next = new Map(current);
    const boardMap = new Map(current.get(boardKey));
    boardMap.set(threadId, stoppedAt);
    next.set(boardKey, boardMap);
    return next;
  });
}

function clearPhoneSessionStopped(
  registry: AtomRegistry.AtomRegistry,
  boardKey: string,
  threadId: string,
) {
  registry.update(phoneSessionStoppedAtom, (current) => {
    const existing = current.get(boardKey);
    if (existing === undefined || !existing.has(threadId)) return current;
    const next = new Map(current);
    const boardMap = new Map(existing);
    boardMap.delete(threadId);
    if (boardMap.size === 0) next.delete(boardKey);
    else next.set(boardKey, boardMap);
    return next;
  });
}

export function mergePhoneStopped(
  board: Board,
  session: ReadonlyMap<string, ReadonlyMap<string, string>>,
  boardKey: string,
): ReadonlyMap<string, string> {
  const fromDisk = stoppedSupervisorsMap(board);
  const extra = session.get(boardKey);
  if (extra === undefined || extra.size === 0) return fromDisk;
  return new Map([...fromDisk, ...extra]);
}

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
        return liveDescendantThreads(response.value.threads, supervisorThreadId);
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
      markUserStopped: async (threadId, stoppedAt) => {
        const relativePath = `${BOARDS_DIR}/${choice.listed.folder}/${BOARD_FILE}`;
        const apply = (board: Board): Board => withStoppedSupervisor(board, threadId, stoppedAt);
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
          clearPhoneSessionStopped(registry, choice.key, threadId);
          return null;
        } catch (failure) {
          markPhoneSessionStopped(registry, choice.key, threadId, stoppedAt);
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
    target,
  );

  registry.update(phoneStopResultByTicketAtom, (current) => {
    const next = new Map(current);
    next.set(phoneStopResultKey(choice.key, ticketKey), result);
    return next;
  });
  return result;
}

export async function resumeSupervisorOnPhone(
  registry: AtomRegistry.AtomRegistry,
  params: {
    readonly environmentId: EnvironmentId;
    readonly boardKey: string;
    readonly orchestratorThreadId: string | null;
    readonly ticketKey: string;
    readonly threadId: string;
    readonly reason: string;
  },
): Promise<string | null> {
  if (params.orchestratorThreadId === null) return "Start this board's orchestrator first.";
  const key = phoneStopResultKey(params.boardKey, params.ticketKey);
  registry.update(phoneStopResultByTicketAtom, (current) => {
    if (!current.has(key)) return current;
    const next = new Map(current);
    next.delete(key);
    return next;
  });
  clearPhoneSessionStopped(registry, params.boardKey, params.threadId);
  return forYouEngine(registry, params.environmentId, params.orchestratorThreadId).message(
    async () =>
      supervisorStuckMessage({
        ticketKey: params.ticketKey,
        threadId: params.threadId,
        reason: params.reason,
      }),
  );
}
