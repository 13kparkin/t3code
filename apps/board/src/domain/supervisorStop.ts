import { type CloudRun, cloudRunDriver, cloudRunLink } from "./cloudRun";
import { SUPERVISOR_ROLE } from "./roleRegistry";

export const STOP_IN_FLIGHT = "*";
export const SAFE_TICKET_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
export const SAFE_ID_PATTERN = /^[A-Za-z0-9:._%-]{1,250}$/;

export const safeTicket = (key: string) => (SAFE_TICKET_PATTERN.test(key) ? key : "ticket");
export const safeId = (id: string, fallback: string) => (SAFE_ID_PATTERN.test(id) ? id : fallback);

export const stopResultKey = (boardKey: string, ticketKey: string) => `${boardKey}/${ticketKey}`;

/** Updates a board-keyed session-stopped map (`runId === null` removes the entry). */
export function withSessionStop(
  current: ReadonlyMap<string, ReadonlyMap<string, string>>,
  boardKey: string,
  threadId: string,
  runId: string | null,
): ReadonlyMap<string, ReadonlyMap<string, string>> {
  const existing = current.get(boardKey);
  if (runId === null) {
    if (existing === undefined || !existing.has(threadId)) return current;
    const next = new Map(current);
    const board = new Map(existing);
    board.delete(threadId);
    if (board.size === 0) next.delete(boardKey);
    else next.set(boardKey, board);
    return next;
  }
  if (existing?.get(threadId) === runId) return current;
  const next = new Map(current);
  const board = new Map(existing ?? []);
  board.set(threadId, runId);
  next.set(boardKey, board);
  return next;
}

/** Merges persisted `board.json` stopped supervisors with in-flight or unsaved session entries. */
export function mergeStoppedMaps(
  fromDisk: ReadonlyMap<string, string>,
  session: ReadonlyMap<string, string> | undefined,
): ReadonlyMap<string, string> {
  if (session === undefined || session.size === 0) return fromDisk;
  return new Map([...fromDisk, ...session]);
}

export interface UnstoppedWorker {
  readonly id: string;
  readonly role: string;
  readonly kind: "local" | "cloud";
  readonly driver?: string | null;
  readonly url?: string | null;
  readonly reason: string;
}

export interface StopSupervisorResult {
  readonly ticketKey: string;
  readonly supervisorThreadId: string;
  readonly stoppedLocalCount: number;
  readonly unstopped: ReadonlyArray<UnstoppedWorker>;
  readonly stopSaveError: string | null;
  readonly noticeError: string | null;
}

export const supervisorStoppedMessage = (params: {
  readonly ticketKey: string;
  readonly threadId: string;
  readonly unstopped: ReadonlyArray<UnstoppedWorker>;
}) => {
  const ticket = safeTicket(params.ticketKey);
  const thread = safeId(params.threadId, "supervisor");
  const extra =
    params.unstopped.length === 0
      ? ""
      : ` Could not stop: ${params.unstopped.map((worker) => `${safeId(worker.id, "worker")} (${worker.kind})`).join(", ")}.`;
  return `Supervisor stopped: [${ticket}] supervisor (${thread}) was stopped by the user. Do not auto-resume.${extra}`;
};

export interface PostStopFamilyState {
  readonly children: ReadonlyArray<{ readonly threadId: string; readonly role: string }>;
  readonly supervisorLatestRunId: string | null;
}

export interface StopSupervisorPorts {
  readonly stopThread: (threadId: string) => Promise<void>;
  readonly listLiveChildren: (supervisorThreadId: string) => Promise<PostStopFamilyState>;
  readonly listScheduledTasks?: (threadIds: ReadonlySet<string>) => Promise<ReadonlyArray<string>>;
  readonly deleteScheduledTask?: (taskId: string) => Promise<void>;
  readonly markUserStopped: (
    threadId: string,
    runId: string | null,
  ) => Promise<string | null> | string | null | Promise<void> | void;
  readonly notifyOrchestrator?: (message: string) => Promise<string | null>;
}

export interface StopSupervisorTarget {
  readonly ticketKey: string;
  readonly supervisorThreadId: string;
  readonly initialLocalChildren: ReadonlyArray<{
    readonly threadId: string;
    readonly role: string;
  }>;
  readonly liveCloudRuns: ReadonlyArray<CloudRun>;
}

async function persistStop(
  ports: Pick<StopSupervisorPorts, "markUserStopped">,
  threadId: string,
  runId: string | null,
): Promise<string | null> {
  try {
    const saved = await ports.markUserStopped(threadId, runId);
    return saved != null && saved !== "" ? saved : null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Stops a supervisor, its local workers, and bound schedules, naming anything it could not stop. */
export async function runStopSupervisor(
  ports: StopSupervisorPorts,
  target: StopSupervisorTarget,
): Promise<StopSupervisorResult> {
  const unstopped: UnstoppedWorker[] = [];
  let stoppedLocalCount = 0;
  const initialChildren = new Map(
    target.initialLocalChildren.map((child) => [child.threadId, child]),
  );

  // Mark "*" before stopping so a watcher tick cannot race while stopThread is in flight.
  let stopSaveError = await persistStop(ports, target.supervisorThreadId, STOP_IN_FLIGHT);

  try {
    await ports.stopThread(target.supervisorThreadId);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    unstopped.push({
      id: target.supervisorThreadId,
      role: SUPERVISOR_ROLE,
      kind: "local",
      reason,
    });
    const clearError = await persistStop(ports, target.supervisorThreadId, null);
    return {
      ticketKey: target.ticketKey,
      supervisorThreadId: target.supervisorThreadId,
      stoppedLocalCount: 0,
      unstopped,
      stopSaveError: clearError ?? `Could not stop supervisor: ${reason}`,
      noticeError: null,
    };
  }

  if (ports.listScheduledTasks !== undefined && ports.deleteScheduledTask !== undefined) {
    const familyIds = new Set([target.supervisorThreadId, ...initialChildren.keys()]);
    const taskIds = await ports.listScheduledTasks(familyIds).catch(() => []);
    for (const taskId of taskIds) {
      await ports.deleteScheduledTask(taskId).catch(() => undefined);
    }
  }

  let postStop: PostStopFamilyState | null = null;
  try {
    postStop = await ports.listLiveChildren(target.supervisorThreadId);
  } catch (error) {
    const reason = `Could not verify children stopped: ${error instanceof Error ? error.message : String(error)}`;
    if (initialChildren.size === 0) {
      unstopped.push({ id: "children", role: "worker", kind: "local", reason });
    } else {
      for (const child of initialChildren.values()) {
        unstopped.push({ id: child.threadId, role: child.role, kind: "local", reason });
      }
    }
  }

  if (postStop !== null) {
    const finalSaveError = await persistStop(
      ports,
      target.supervisorThreadId,
      postStop.supervisorLatestRunId ?? "",
    );
    if (finalSaveError !== null) stopSaveError = finalSaveError;
    const remainingIds = new Set(postStop.children.map((child) => child.threadId));
    for (const childId of initialChildren.keys()) {
      if (!remainingIds.has(childId)) stoppedLocalCount += 1;
    }
    for (const straggler of postStop.children) {
      try {
        await ports.stopThread(straggler.threadId);
        stoppedLocalCount += 1;
      } catch (error) {
        unstopped.push({
          id: straggler.threadId,
          role: straggler.role,
          kind: "local",
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  for (const run of target.liveCloudRuns) {
    unstopped.push({
      id: run.id,
      role: run.role,
      kind: "cloud",
      driver: cloudRunDriver(run),
      url: cloudRunLink(run)?.url ?? null,
      reason: "External cloud run cannot be stopped from the board",
    });
  }

  let noticeError: string | null = null;
  if (ports.notifyOrchestrator !== undefined) {
    try {
      noticeError = await ports.notifyOrchestrator(
        supervisorStoppedMessage({
          ticketKey: target.ticketKey,
          threadId: target.supervisorThreadId,
          unstopped,
        }),
      );
    } catch (error) {
      noticeError = error instanceof Error ? error.message : String(error);
    }
  }

  return {
    ticketKey: target.ticketKey,
    supervisorThreadId: target.supervisorThreadId,
    stoppedLocalCount,
    unstopped,
    stopSaveError,
    noticeError,
  };
}
