import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { BOARDS_DIR } from "../domain/board";
import { inBatches } from "../domain/batches";
import { FileTooLargeError } from "../domain/storeRead";
import {
  nextSupervisorRecords,
  type SupervisorStatusRead,
  type SupervisorStatusRecord,
  supervisorStatusRelativePath,
  supervisorStatusTargets,
} from "../domain/supervisorStatus";
import { parseTickets } from "../domain/ticket";
import { supervisorTicketKeysFromFamily } from "./boardModel";
import { boardEngine, boardProjectAtom, projectBoardsAtom } from "./boards";
import { threadFamilies } from "./family";
import { boardStoreAtom } from "./orchestrator";
import { storePollAtom } from "./storePoll";

const EMPTY: ReadonlyMap<string, SupervisorStatusRecord> = new Map();
const READ_BATCH = 6;
const FULL_READ_MS = 30_000;

export interface SupervisorStatusesState {
  readonly loaded: boolean;
  readonly records: ReadonlyMap<string, SupervisorStatusRecord>;
}

const EMPTY_LOADED: SupervisorStatusesState = { loaded: true, records: EMPTY };
const EMPTY_LOADING: SupervisorStatusesState = { loaded: false, records: EMPTY };

/** Session fallback when saving `stoppedSupervisors` to `board.json` fails, keyed by boardKey -> threadId -> stoppedAt. */
export const sessionStoppedSupervisorsAtom = Atom.make<
  ReadonlyMap<string, ReadonlyMap<string, string>>
>(new Map()).pipe(Atom.keepAlive, Atom.withLabel("session-stopped-supervisors"));

export function markSessionStopped(
  registry: AtomRegistry.AtomRegistry,
  boardKey: string,
  threadId: string,
  stoppedAt: string,
) {
  registry.update(sessionStoppedSupervisorsAtom, (current) => {
    const next = new Map(current);
    const board = new Map(next.get(boardKey) ?? []);
    board.set(threadId, stoppedAt);
    next.set(boardKey, board);
    return next;
  });
}

export function clearSessionStopped(
  registry: AtomRegistry.AtomRegistry,
  boardKey: string,
  threadId: string,
) {
  registry.update(sessionStoppedSupervisorsAtom, (current) => {
    const existing = current.get(boardKey);
    if (existing === undefined || !existing.has(threadId)) return current;
    const next = new Map(current);
    const board = new Map(existing);
    board.delete(threadId);
    if (board.size === 0) next.delete(boardKey);
    else next.set(boardKey, board);
    return next;
  });
}

const targetKeysAtom = Atom.family((key: string) =>
  Atom.make((get): string => {
    const split = key.indexOf("/");
    const projectId = key.slice(0, split);
    const folder = key.slice(split + 1);
    const project = get(boardProjectAtom(projectId));
    const boards = get(projectBoardsAtom(projectId));
    const listed =
      boards.status === "ready"
        ? boards.boards.find((entry) => entry.ok && entry.folder === folder)
        : undefined;
    const orchId = listed?.ok === true ? listed.board.orchestratorThreadId : null;
    const ticketsText = get(boardStoreAtom(key))?.tickets ?? null;
    if (ticketsText === null) return "";
    const parsed = parseTickets(ticketsText);
    if (Result.isFailure(parsed)) return "";
    const snapshot =
      project === undefined || orchId === null
        ? []
        : (get(threadFamilies.snapshotAtom(project.environmentId))?.threads ?? []).filter(
            (row) =>
              row.lineage.rootThreadId === orchId &&
              row.archivedAt === null &&
              row.deletedAt === null,
          );
    const supKeys = supervisorTicketKeysFromFamily(snapshot);
    return JSON.stringify(supervisorStatusTargets(parsed.success, supKeys).toSorted());
  }).pipe(Atom.withLabel(`supervisor-status-targets:${key}`)),
);

/**
 * Polls `artifacts/<key>/supervisor-status.json` ONLY for active tickets that have a supervisor
 * thread (in `tickets.json` or the live thread family), using `sizes` to avoid redundant reads.
 */
export const supervisorStatusesStateAtom = Atom.family((key: string) =>
  Atom.make<SupervisorStatusesState>((get) => {
    const split = key.indexOf("/");
    const projectId = key.slice(0, split);
    const folder = key.slice(split + 1);
    const project = get(boardProjectAtom(projectId));
    const targetsRaw = get(targetKeysAtom(key));
    const targets: ReadonlyArray<string> = targetsRaw === "" ? [] : JSON.parse(targetsRaw);
    if (project === undefined || targets.length === 0) return EMPTY_LOADED;

    const { registry } = get;
    const { files } = boardEngine(registry, project.environmentId);
    const dir = `${BOARDS_DIR}/${folder}`;
    const relPath = (ticketKey: string) => `${dir}/${supervisorStatusRelativePath(ticketKey)}`;
    const absPath = (ticketKey: string) => `${project.workspaceRoot}/${relPath(ticketKey)}`;
    let mounted = true;
    let reading: Promise<void> | null = null;
    const lastText = new Map<string, string | null>();
    const lastSize = new Map<string, number | null>();
    let lastFullAt = 0;

    const read = async (sizes: ReadonlyMap<string, number | null> | null) => {
      const now = Date.now();
      const fullDue = sizes === null || now - lastFullAt >= FULL_READ_MS;
      const toRead = targets.filter((ticketKey) => {
        if (sizes === null) return true;
        const size = sizes.get(absPath(ticketKey)) ?? null;
        const prevSize = lastSize.get(ticketKey);
        if (size === null && prevSize === null) return false;
        return fullDue || size !== prevSize;
      });
      if (sizes !== null) {
        for (const ticketKey of targets) {
          lastSize.set(ticketKey, sizes.get(absPath(ticketKey)) ?? null);
        }
      }
      if (toRead.length === 0) {
        const current = Option.getOrElse(get.self<SupervisorStatusesState>(), () => EMPTY_LOADING);
        if (!current.loaded) get.setSelf({ loaded: true, records: current.records });
        return;
      }
      if (fullDue) lastFullAt = now;

      const batch = await inBatches(
        toRead,
        READ_BATCH,
        async (ticketKey): Promise<SupervisorStatusRead | null> => {
          try {
            const text = await files.read(project.workspaceRoot, relPath(ticketKey));
            if (text === lastText.get(ticketKey)) return null;
            lastText.set(ticketKey, text);
            return text === null
              ? { ticketKey, kind: "missing" }
              : { ticketKey, kind: "text", text };
          } catch (error) {
            if (error instanceof FileTooLargeError) {
              lastText.set(ticketKey, null);
              return { ticketKey, kind: "unreadable", reason: error.message };
            }
            return null;
          }
        },
      );
      if (!mounted) return;

      const reads = batch.filter((entry): entry is SupervisorStatusRead => entry !== null);
      const current = Option.getOrElse(get.self<SupervisorStatusesState>(), () => EMPTY_LOADING);
      const { next, changed } = nextSupervisorRecords(current.records, targets, reads);
      if (!current.loaded || changed) get.setSelf({ loaded: true, records: next });
    };

    const round = (sizes: ReadonlyMap<string, number | null> | null) => {
      reading ??= read(sizes)
        .catch(() => undefined)
        .finally(() => {
          reading = null;
        });
      return reading;
    };

    void round(null);
    const leave = get(storePollAtom).add({
      environmentId: project.environmentId,
      paths: targets.map(absPath),
      round,
    });
    get.addFinalizer(() => {
      mounted = false;
      leave();
    });
    return Option.getOrElse(get.self<SupervisorStatusesState>(), () => EMPTY_LOADING);
  }).pipe(Atom.withLabel(`supervisor-statuses-state:${key}`)),
);

export const supervisorStatusesAtom = Atom.family((key: string) =>
  Atom.readable((get) => get(supervisorStatusesStateAtom(key)).records).pipe(
    Atom.withLabel(`supervisor-statuses:${key}`),
  ),
);
