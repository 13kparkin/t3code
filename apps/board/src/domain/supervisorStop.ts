import { type CloudRun, cloudRunDriver, cloudRunLink } from "./cloudRun";
import { SUPERVISOR_ROLE } from "./roleRegistry";

export const SAFE_TICKET_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
export const SAFE_ID_PATTERN = /^[A-Za-z0-9:._-]{1,80}$/;

export const safeTicket = (key: string) => (SAFE_TICKET_PATTERN.test(key) ? key : "ticket");
export const safeId = (id: string, fallback: string) => (SAFE_ID_PATTERN.test(id) ? id : fallback);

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

export interface StopSupervisorPorts {
  readonly stopThread: (threadId: string) => Promise<void>;
  readonly listLiveChildren: (
    supervisorThreadId: string,
  ) => Promise<ReadonlyArray<{ readonly threadId: string; readonly role: string }>>;
  readonly listScheduledTasks?: (threadIds: ReadonlySet<string>) => Promise<ReadonlyArray<string>>;
  readonly deleteScheduledTask?: (taskId: string) => Promise<void>;
  readonly markUserStopped: (
    threadId: string,
    stoppedAt: string,
  ) => Promise<string | null> | string | null | Promise<void> | void;
  readonly notifyOrchestrator?: (message: string) => Promise<string | null>;
  readonly now?: () => number;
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

/** Stops a supervisor, its local workers, and bound schedules, naming anything it could not stop. */
export async function runStopSupervisor(
  ports: StopSupervisorPorts,
  target: StopSupervisorTarget,
): Promise<StopSupervisorResult> {
  const clock = ports.now ?? Date.now;
  const unstopped: UnstoppedWorker[] = [];
  let stoppedLocalCount = 0;
  const initialChildren = new Map(
    target.initialLocalChildren.map((child) => [child.threadId, child]),
  );

  try {
    await ports.stopThread(target.supervisorThreadId);
  } catch (error) {
    unstopped.push({
      id: target.supervisorThreadId,
      role: SUPERVISOR_ROLE,
      kind: "local",
      reason: error instanceof Error ? error.message : String(error),
    });
  }

  let stopSaveError: string | null = null;
  try {
    const saved = await ports.markUserStopped(
      target.supervisorThreadId,
      new Date(clock()).toISOString(),
    );
    if (saved != null && saved !== "") stopSaveError = saved;
  } catch (error) {
    stopSaveError = error instanceof Error ? error.message : String(error);
  }

  if (ports.listScheduledTasks !== undefined && ports.deleteScheduledTask !== undefined) {
    const familyIds = new Set([target.supervisorThreadId, ...initialChildren.keys()]);
    const taskIds = await ports.listScheduledTasks(familyIds).catch(() => []);
    for (const taskId of taskIds) {
      await ports.deleteScheduledTask(taskId).catch(() => undefined);
    }
  }

  let remaining: ReadonlyArray<{ readonly threadId: string; readonly role: string }> | null = null;
  try {
    remaining = await ports.listLiveChildren(target.supervisorThreadId);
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

  if (remaining !== null) {
    const remainingIds = new Set(remaining.map((child) => child.threadId));
    for (const childId of initialChildren.keys()) {
      if (!remainingIds.has(childId)) stoppedLocalCount += 1;
    }
    for (const straggler of remaining) {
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
