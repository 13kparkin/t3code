import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Result from "effect/Result";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";

import { ticketStuckReason } from "../board/ticketStatus";
import { stoppedSupervisorsMap, withStoppedSupervisor } from "../domain/board";
import { SUPERVISOR_ROLE } from "../domain/roleRegistry";
import {
  isUserStoppedSupervisor,
  mergeStoppedMaps,
  runStopSupervisor,
  STOP_IN_FLIGHT,
  stopResultKey,
  type StopSupervisorResult,
  supervisorStuckKey,
  supervisorStuckMessage,
} from "../domain/supervisorStatus";
import { parseTickets, type Ticket } from "../domain/ticket";
import { createDriverLookup } from "../providers/modelTag";
import {
  type AgentView,
  joinBoard,
  liveDescendantThreads,
  supervisorStopTarget,
  supervisorThreadOf,
  supervisorTicketKeysFromFamily,
  type ThreadAgentView,
} from "./boardModel";
import { boardEngine, projectBoardsAtom, reloadBoard, saveBoardChange } from "./boards";
import { cloudMovesAtom } from "./cloudWatch";
import { threadFamilies } from "./family";
import { boardStoreAtom } from "./orchestrator";
import { messageOrchestrator } from "./orchestratorMessage";
import { activeBoardsAtom } from "./roleTargets";
import { engineProvidersAtom, serverEnvironment } from "./server";
import {
  sessionStoppedSupervisorsAtom,
  setSessionStopped,
  supervisorStatusesAtom,
  supervisorStatusesStateAtom,
} from "./supervisorStatus";

const WATCH_MS = 30_000;

/** Latest `stopSupervisor` outcome per `boardKey/ticketKey`, used to name unstopped workers inline. */
export const stopResultByTicketAtom = Atom.make<ReadonlyMap<string, StopSupervisorResult>>(
  new Map(),
).pipe(Atom.keepAlive, Atom.withLabel("supervisor-stop-results"));

export function clearStopResult(
  registry: AtomRegistry.AtomRegistry,
  boardKey: string,
  ticketKey: string,
) {
  const key = stopResultKey(boardKey, ticketKey);
  registry.update(stopResultByTicketAtom, (current) => {
    if (!current.has(key)) return current;
    const next = new Map(current);
    next.delete(key);
    return next;
  });
}

type BoardProject = Pick<EnvironmentProject, "id" | "environmentId" | "workspaceRoot">;

export interface StopSupervisorParams {
  readonly project: BoardProject;
  readonly folder: string;
  readonly orchestratorThreadId: string | null;
  readonly ticketKey: string;
  readonly supervisor: Pick<ThreadAgentView, "threadId">;
  readonly agents: ReadonlyArray<AgentView>;
}

/**
 * The single desktop Stop action for a supervisor: called from the ticket, the agent panel, and
 * the chat composer's Stop button. Persists the user stop into `board.json` with a session fallback.
 */
export async function stopSupervisor(
  registry: AtomRegistry.AtomRegistry,
  params: StopSupervisorParams,
): Promise<StopSupervisorResult> {
  const { project, folder, orchestratorThreadId, ticketKey, supervisor, agents } = params;
  const { environmentId } = project;
  const boardKey = `${project.id}/${folder}`;
  const engine = boardEngine(registry, environmentId);
  const target = supervisorStopTarget(ticketKey, supervisor, agents);

  const result = await runStopSupervisor(
    {
      stopThread: (threadId) => engine.threads.stop(threadId),
      listLiveChildren: async (supervisorThreadId) => {
        const family = await engine.familyThreads(orchestratorThreadId ?? supervisorThreadId);
        return {
          children: liveDescendantThreads(family, supervisorThreadId),
          supervisorLatestRunId:
            family.find((row) => row.id === supervisorThreadId)?.latestRunId ?? null,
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
      markUserStopped: async (threadId, runId) => {
        setSessionStopped(registry, boardKey, threadId, runId);
        try {
          await saveBoardChange(registry, project, folder, (board) =>
            withStoppedSupervisor(board, threadId, runId),
          );
          if (runId !== STOP_IN_FLIGHT) setSessionStopped(registry, boardKey, threadId, null);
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
              messageOrchestrator(
                registry,
                environmentId,
                orchestratorThreadId,
                async () => message,
              ),
          }),
    },
    target,
  );

  registry.update(stopResultByTicketAtom, (current) => {
    const next = new Map(current);
    next.set(stopResultKey(boardKey, ticketKey), result);
    return next;
  });
  return result;
}

/** Routes a chat Composer Stop click through `stopSupervisor` whenever `threadId` is a supervisor thread. */
export async function stopSupervisorForThread(
  registry: AtomRegistry.AtomRegistry,
  project: BoardProject,
  threadId: string,
): Promise<{ readonly handled: boolean; readonly error: string | null }> {
  const boards = registry.get(projectBoardsAtom(project.id));
  if (boards.status !== "ready") return { handled: false, error: null };
  const snapshot = registry.get(threadFamilies.snapshotAtom(project.environmentId))?.threads ?? [];
  const driverOf = createDriverLookup(registry.get(engineProvidersAtom));
  const moves = registry.get(cloudMovesAtom);
  for (const listed of boards.boards) {
    if (!listed.ok || listed.board.archived || listed.board.orchestratorThreadId === null) continue;
    const key = `${project.id}/${listed.folder}`;
    const store = registry.get(boardStoreAtom(key));
    if (store?.tickets == null) continue;
    const parsed = parseTickets(store.tickets);
    if (Result.isFailure(parsed)) continue;
    const family = snapshot.filter(
      (row) =>
        row.lineage.rootThreadId === listed.board.orchestratorThreadId &&
        row.archivedAt === null &&
        row.deletedAt === null,
    );
    const model = joinBoard({
      tickets: parsed.success,
      family,
      cloudRuns: [],
      orchestratorThreadId: listed.board.orchestratorThreadId,
      driverOf,
      supervisorStatuses: registry.get(supervisorStatusesAtom(key)),
      cloudMoves: moves,
    });
    for (const lane of Object.values(model.lanes)) {
      for (const view of lane) {
        const sup = supervisorThreadOf(view.agents);
        if (sup?.threadId !== threadId) continue;
        const outcome = await stopSupervisor(registry, {
          project,
          folder: listed.folder,
          orchestratorThreadId: listed.board.orchestratorThreadId,
          ticketKey: view.ticket.key,
          supervisor: sup,
          agents: view.agents,
        });
        return { handled: true, error: outcome.stopSaveError ?? outcome.noticeError };
      }
    }
  }
  return { handled: false, error: null };
}

/** Sends one resume or late-handoff notice to the orchestrator for a stuck supervisor. */
export async function resumeSupervisor(
  registry: AtomRegistry.AtomRegistry,
  params: {
    readonly project: BoardProject;
    readonly folder: string;
    readonly orchestratorThreadId: string | null;
    readonly ticketKey: string;
    readonly threadId: string;
    readonly reason: string;
  },
): Promise<string | null> {
  if (params.orchestratorThreadId === null) return "Start this board's orchestrator first.";
  const boardKey = `${params.project.id}/${params.folder}`;
  clearStopResult(registry, boardKey, params.ticketKey);
  setSessionStopped(registry, boardKey, params.threadId, null);
  await saveBoardChange(registry, params.project, params.folder, (board) =>
    withStoppedSupervisor(board, params.threadId, null),
  ).catch(() => undefined);
  return messageOrchestrator(
    registry,
    params.project.environmentId,
    params.orchestratorThreadId,
    async () =>
      supervisorStuckMessage({
        ticketKey: params.ticketKey,
        threadId: params.threadId,
        reason: params.reason,
      }),
  );
}

function mergedStoppedForBoard(
  registry: AtomRegistry.AtomRegistry,
  projectId: string,
  folder: string,
  fallback: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  const boardKey = `${projectId}/${folder}`;
  const listing = registry.get(projectBoardsAtom(projectId));
  const match =
    listing.status === "ready" ? listing.boards.find((entry) => entry.folder === folder) : null;
  const fromDisk = match != null && match.ok ? stoppedSupervisorsMap(match.board) : fallback;
  return mergeStoppedMaps(fromDisk, registry.get(sessionStoppedSupervisorsAtom).get(boardKey));
}

/**
 * Watches every active board that has `supervisors` on or a supervisor thread, mounting its
 * thread family and status-file watcher so background boards and restarts are covered too.
 */
export const supervisorWatchAtom = Atom.make((get) => {
  const notified = new Set<string>();
  const mountedFamilies = new Map<string, () => void>();
  const mountedStatuses = new Map<string, () => void>();

  const parseBoardTickets = (boards: ReturnType<typeof activeBoardsAtom.read>) => {
    const ticketsByKey = new Map<string, ReadonlyArray<Ticket>>();
    for (const { project, listed } of boards) {
      const key = `${project.id}/${listed.folder}`;
      const raw = get.registry.get(boardStoreAtom(key))?.tickets;
      if (raw == null) continue;
      const parsed = parseTickets(raw);
      if (Result.isSuccess(parsed)) ticketsByKey.set(key, parsed.success);
    }
    return ticketsByKey;
  };

  const syncMounts = (
    boards: ReturnType<typeof activeBoardsAtom.read>,
    ticketsByKey: ReadonlyMap<string, ReadonlyArray<Ticket>>,
  ) => {
    const wantedFamilies = new Set<string>();
    const wantedStatuses = new Set<string>();

    for (const { project, listed } of boards) {
      const orchId = listed.board.orchestratorThreadId;
      if (orchId === null) continue;
      const key = `${project.id}/${listed.folder}`;
      const tickets = ticketsByKey.get(key) ?? [];
      const hasTicketSupervisor = tickets.some(
        (ticket) => ticket.threads?.some((entry) => entry.role === SUPERVISOR_ROLE) === true,
      );
      const snapshot = get.registry.get(
        threadFamilies.snapshotAtom(project.environmentId),
      )?.threads;
      const boardRows = snapshot?.filter((row) => row.lineage.rootThreadId === orchId) ?? [];
      const hasFamilySupervisor = supervisorTicketKeysFromFamily(boardRows).size > 0;
      if (listed.board.supervisors !== true && !hasTicketSupervisor && !hasFamilySupervisor) {
        continue;
      }
      const famKey = `${project.environmentId}/${orchId}`;
      wantedFamilies.add(famKey);
      if (!mountedFamilies.has(famKey)) {
        mountedFamilies.set(
          famKey,
          threadFamilies.mount(get.registry, project.environmentId, ThreadId.make(orchId)),
        );
      }
      wantedStatuses.add(key);
      if (!mountedStatuses.has(key)) {
        mountedStatuses.set(key, get.registry.mount(supervisorStatusesStateAtom(key)));
      }
    }

    for (const [famKey, unmount] of mountedFamilies) {
      if (!wantedFamilies.has(famKey)) {
        unmount();
        mountedFamilies.delete(famKey);
      }
    }
    for (const [statusKey, unmount] of mountedStatuses) {
      if (!wantedStatuses.has(statusKey)) {
        unmount();
        mountedStatuses.delete(statusKey);
      }
    }
  };

  const tick = async () => {
    const boards = get.registry.get(activeBoardsAtom);
    const ticketsByKey = parseBoardTickets(boards);
    syncMounts(boards, ticketsByKey);
    const providers = get.registry.get(engineProvidersAtom);
    const driverOf = createDriverLookup(providers);
    const moves = get.registry.get(cloudMovesAtom);
    const now = Date.now();

    for (const { project, listed } of boards) {
      const orchId = listed.board.orchestratorThreadId;
      if (orchId === null) continue;
      const key = `${project.id}/${listed.folder}`;
      if (!mountedStatuses.has(key)) continue;

      const familyResult = get.registry.get(
        threadFamilies.familyAtom(project.environmentId, ThreadId.make(orchId)),
      );
      if (familyResult.waiting || !AsyncResult.isSuccess(familyResult)) continue;
      const snapshot = get.registry.get(
        threadFamilies.snapshotAtom(project.environmentId),
      )?.threads;
      if (snapshot === undefined) continue;
      const statusState = get.registry.get(supervisorStatusesStateAtom(key));
      if (!statusState.loaded) continue;

      const tickets = ticketsByKey.get(key);
      if (tickets === undefined) continue;

      const family = snapshot.filter(
        (row) =>
          row.lineage.rootThreadId === orchId && row.archivedAt === null && row.deletedAt === null,
      );
      const model = joinBoard({
        tickets,
        family,
        cloudRuns: [],
        orchestratorThreadId: orchId,
        driverOf,
        supervisorStatuses: statusState.records,
        cloudMoves: moves,
      });

      const initialStopped = mergedStoppedForBoard(
        get.registry,
        project.id,
        listed.folder,
        stoppedSupervisorsMap(listed.board),
      );
      const unnotified: Array<{
        readonly ticketKey: string;
        readonly supervisor: ThreadAgentView;
        readonly statusUpdatedAt: string | null;
        readonly reason: string;
        readonly dedupeKey: string;
      }> = [];

      for (const lane of Object.values(model.lanes)) {
        for (const view of lane) {
          const sup = supervisorThreadOf(view.agents);
          if (sup === null) continue;
          const reason = ticketStuckReason(view, initialStopped, now);
          if (reason === null) continue;
          const dedupeKey = supervisorStuckKey({
            threadId: sup.threadId,
            latestRunId: sup.latestRunId,
            statusUpdatedAt: view.supervisor?.status?.updatedAt ?? null,
            reason,
          });
          if (notified.has(dedupeKey)) continue;
          unnotified.push({
            ticketKey: view.ticket.key,
            supervisor: sup,
            statusUpdatedAt: view.supervisor?.status?.updatedAt ?? null,
            reason,
            dedupeKey,
          });
        }
      }

      if (unnotified.length === 0) continue;
      await reloadBoard(get.registry, project, listed.folder).catch(() => undefined);
      const currentStopped = mergedStoppedForBoard(
        get.registry,
        project.id,
        listed.folder,
        initialStopped,
      );

      for (const item of unnotified) {
        if (isUserStoppedSupervisor(currentStopped, item.supervisor)) continue;
        notified.add(item.dedupeKey);
        void messageOrchestrator(get.registry, project.environmentId, orchId, async () =>
          supervisorStuckMessage({
            ticketKey: item.ticketKey,
            threadId: item.supervisor.threadId,
            reason: item.reason,
          }),
        ).then((failure) => {
          if (failure !== null) notified.delete(item.dedupeKey);
        });
      }
    }
  };

  const initialBoards = get.registry.get(activeBoardsAtom);
  syncMounts(initialBoards, parseBoardTickets(initialBoards));
  const timer = setInterval(() => void tick(), WATCH_MS);
  get.addFinalizer(() => {
    clearInterval(timer);
    for (const unmount of mountedFamilies.values()) unmount();
    for (const unmount of mountedStatuses.values()) unmount();
  });
}).pipe(Atom.withLabel("supervisor-watch"));
