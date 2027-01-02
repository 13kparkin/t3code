import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { type EnvironmentId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import * as Result from "effect/Result";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";

import { stoppedSupervisorsSet, withStoppedSupervisor } from "../domain/board";
import { isUnknown } from "../domain/cloudRun";
import { SUPERVISOR_ROLE } from "../domain/roleRegistry";
import {
  isUserStoppedSupervisor,
  runStopSupervisor,
  type StopSupervisorResult,
  supervisorStuckKey,
  supervisorStuckMessage,
  supervisorStuckReason,
  userStoppedKey,
} from "../domain/supervisorStatus";
import { parseTickets } from "../domain/ticket";
import { isThreadWorking } from "../domain/threadWork";
import { createDriverLookup } from "../providers/modelTag";
import {
  type AgentView,
  type CloudAgentView,
  joinBoard,
  supervisorThreadOf,
  type ThreadAgentView,
} from "./boardModel";
import { boardEngine, projectBoardsAtom, reloadBoard, saveBoardChange } from "./boards";
import { cloudMovesAtom } from "./cloudWatch";
import { threadFamilies } from "./family";
import { boardStoreAtom } from "./orchestrator";
import { messageOrchestrator } from "./orchestratorMessage";
import { activeBoardsAtom } from "./roleTargets";
import { engineProvidersAtom, serverEnvironment } from "./server";
import { supervisorStatusesAtom } from "./supervisorStatus";

const WATCH_MS = 30_000;

/** Latest `stopSupervisor` outcome per ticket key, used to name unstopped workers inline. */
export const stopResultByTicketAtom = Atom.make<ReadonlyMap<string, StopSupervisorResult>>(
  new Map(),
).pipe(Atom.keepAlive, Atom.withLabel("supervisor-stop-results"));

export function clearStopResult(registry: AtomRegistry.AtomRegistry, ticketKey: string) {
  registry.update(stopResultByTicketAtom, (current) => {
    if (!current.has(ticketKey)) return current;
    const next = new Map(current);
    next.delete(ticketKey);
    return next;
  });
}

type BoardProject = Pick<EnvironmentProject, "id" | "environmentId" | "workspaceRoot">;

export interface StopSupervisorParams {
  readonly project: BoardProject;
  readonly folder: string;
  readonly orchestratorThreadId: string | null;
  readonly ticketKey: string;
  readonly supervisor: Pick<ThreadAgentView, "threadId" | "latestRunId">;
  readonly agents: ReadonlyArray<AgentView>;
}

/**
 * The single desktop Stop action for a supervisor: called from the ticket, the agent panel, and
 * the chat composer's Stop button. Persists the user stop into `board.json` so desktop and phone
 * share it across restarts.
 */
export async function stopSupervisor(
  registry: AtomRegistry.AtomRegistry,
  params: StopSupervisorParams,
): Promise<StopSupervisorResult> {
  const { project, folder, orchestratorThreadId, ticketKey, supervisor, agents } = params;
  const { environmentId } = project;
  const { threads } = boardEngine(registry, environmentId);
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
      stopThread: (threadId) => threads.stop(threadId),
      listLiveChildren: async (supervisorThreadId) => {
        const snapshot = registry.get(threadFamilies.snapshotAtom(environmentId))?.threads ?? [];
        return snapshot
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
        try {
          await saveBoardChange(registry, project, folder, (board) =>
            withStoppedSupervisor(board, key),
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
              messageOrchestrator(
                registry,
                environmentId,
                orchestratorThreadId,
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

  registry.update(stopResultByTicketAtom, (current) => {
    const next = new Map(current);
    next.set(ticketKey, result);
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
      (row) => row.lineage.rootThreadId === listed.board.orchestratorThreadId,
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
    readonly environmentId: EnvironmentId;
    readonly orchestratorThreadId: string | null;
    readonly ticketKey: string;
    readonly threadId: string;
    readonly reason: string;
  },
): Promise<string | null> {
  if (params.orchestratorThreadId === null) return "Start this board's orchestrator first.";
  clearStopResult(registry, params.ticketKey);
  return messageOrchestrator(
    registry,
    params.environmentId,
    params.orchestratorThreadId,
    async () =>
      supervisorStuckMessage({
        ticketKey: params.ticketKey,
        threadId: params.threadId,
        reason: params.reason,
      }),
  );
}

function freshStoppedSupervisors(
  registry: AtomRegistry.AtomRegistry,
  projectId: string,
  folder: string,
): ReadonlySet<string> | null {
  const listing = registry.get(projectBoardsAtom(projectId));
  if (listing.status !== "ready") return null;
  const match = listing.boards.find((entry) => entry.folder === folder);
  return match !== undefined && match.ok ? stoppedSupervisorsSet(match.board) : null;
}

/**
 * Watches active boards for stuck supervisors and sends one deduplicated notice per case.
 * Re-reads `board.json` before messaging so a Stop written from the phone is never undone.
 * Does zero work on boards that have no supervisor threads.
 */
export const supervisorWatchAtom = Atom.make((get) => {
  const notified = new Set<string>();
  const tick = async () => {
    const boards = get.registry.get(activeBoardsAtom);
    const providers = get.registry.get(engineProvidersAtom);
    const driverOf = createDriverLookup(providers);
    const moves = get.registry.get(cloudMovesAtom);
    const now = Date.now();

    for (const { project, listed } of boards) {
      const orchId = listed.board.orchestratorThreadId;
      if (orchId === null) continue;
      const snapshot = get.registry.get(
        threadFamilies.snapshotAtom(project.environmentId),
      )?.threads;
      if (snapshot === undefined) continue;
      const family = snapshot.filter((row) => row.lineage.rootThreadId === orchId);
      const hasAnySupervisor = family.some((row) => row.title.includes(SUPERVISOR_ROLE));
      const key = `${project.id}/${listed.folder}`;
      const statuses = get.registry.get(supervisorStatusesAtom(key));
      if (!hasAnySupervisor && statuses.size === 0) continue;

      const store = get.registry.get(boardStoreAtom(key));
      if (store?.tickets == null) continue;
      const parsed = parseTickets(store.tickets);
      if (Result.isFailure(parsed)) continue;

      const model = joinBoard({
        tickets: parsed.success,
        family,
        cloudRuns: [],
        orchestratorThreadId: orchId,
        driverOf,
        supervisorStatuses: statuses,
        cloudMoves: moves,
      });

      const initialStopped = stoppedSupervisorsSet(listed.board);
      const candidates: Array<{
        readonly ticketKey: string;
        readonly threadId: string;
        readonly latestRunId: string | null;
        readonly statusUpdatedAt: string | null;
        readonly reason: string;
      }> = [];

      for (const lane of Object.values(model.lanes)) {
        for (const view of lane) {
          const sup = supervisorThreadOf(view.agents);
          if (sup === null) continue;
          const workers = view.agents
            .filter((agent) => agent.id !== sup.id)
            .map((agent) => ({
              source: agent.source,
              runState: agent.runState,
              unknown:
                agent.source === "cloud" && isUnknown(agent.run, now, agent.orchestratorDown),
              updatedAt: agent.updatedAt,
            }));
          const status = view.supervisor?.status ?? null;
          const reason = supervisorStuckReason({
            ticketStage: view.ticket.stage,
            supervisor: sup,
            workers,
            status,
            userStopped: isUserStoppedSupervisor(initialStopped, sup.threadId, sup.latestRunId),
            now,
          });
          if (reason === null) continue;
          candidates.push({
            ticketKey: view.ticket.key,
            threadId: sup.threadId,
            latestRunId: sup.latestRunId,
            statusUpdatedAt: status?.updatedAt ?? null,
            reason,
          });
        }
      }

      if (candidates.length === 0) continue;
      await reloadBoard(get.registry, project, listed.folder).catch(() => undefined);
      const currentStopped =
        freshStoppedSupervisors(get.registry, project.id, listed.folder) ?? initialStopped;

      for (const item of candidates) {
        if (isUserStoppedSupervisor(currentStopped, item.threadId, item.latestRunId)) continue;
        const dedupeKey = supervisorStuckKey(item);
        if (notified.has(dedupeKey)) continue;
        notified.add(dedupeKey);
        void messageOrchestrator(get.registry, project.environmentId, orchId, async () =>
          supervisorStuckMessage({
            ticketKey: item.ticketKey,
            threadId: item.threadId,
            reason: item.reason,
          }),
        ).then((failure) => {
          if (failure !== null) notified.delete(dedupeKey);
        });
      }
    }
  };
  const timer = setInterval(() => void tick(), WATCH_MS);
  get.addFinalizer(() => clearInterval(timer));
}).pipe(Atom.withLabel("supervisor-watch"));
