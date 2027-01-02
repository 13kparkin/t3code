import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { Atom } from "effect/reactivity";

import { BOARDS_DIR } from "../domain/board";
import { inBatches } from "../domain/batches";
import {
  mergeSupervisorRecord,
  parseSupervisorStatus,
  type SupervisorStatusRecord,
  supervisorStatusRelativePath,
  supervisorStatusTargets,
} from "../domain/supervisorStatus";
import { parseTickets } from "../domain/ticket";
import { boardEngine, boardProjectAtom, lastOpenedBoardAtom, projectBoardsAtom } from "./boards";
import { boardVisibleAtom } from "./boardVisible";
import { boardStoreAtom } from "./orchestrator";
import { storePollAtom } from "./storePoll";

const EMPTY: ReadonlyMap<string, SupervisorStatusRecord> = new Map();
const READ_BATCH = 6;
const BACKGROUND_FULL_MS = 30_000;

const sameRecords = (
  left: ReadonlyMap<string, SupervisorStatusRecord>,
  right: ReadonlyMap<string, SupervisorStatusRecord>,
): boolean => {
  if (left.size !== right.size) return false;
  for (const [key, value] of left) {
    const other = right.get(key);
    if (other === undefined || !Equal.equals(value, other)) return false;
  }
  return true;
};

const targetKeysAtom = Atom.family((key: string) =>
  Atom.make((get): string => {
    const split = key.indexOf("/");
    const projectId = key.slice(0, split);
    const folder = key.slice(split + 1);
    const boards = get(projectBoardsAtom(projectId));
    const listed =
      boards.status === "ready"
        ? boards.boards.find((entry) => entry.ok && entry.folder === folder)
        : undefined;
    const supervisorsOn = listed?.ok === true && listed.board.supervisors === true;
    const ticketsText = get(boardStoreAtom(key))?.tickets ?? null;
    if (ticketsText === null) return "";
    const parsed = parseTickets(ticketsText);
    if (Result.isFailure(parsed)) return "";
    return supervisorStatusTargets(parsed.success, supervisorsOn).toSorted().join("\n");
  }).pipe(Atom.withLabel(`supervisor-status-targets:${key}`)),
);

/**
 * Polls `artifacts/<key>/supervisor-status.json` for active supervised tickets on one board.
 * Watches zero paths when supervisors are off and no active ticket has a supervisor thread.
 */
export const supervisorStatusesAtom = Atom.family((key: string) =>
  Atom.make<ReadonlyMap<string, SupervisorStatusRecord>>((get) => {
    const split = key.indexOf("/");
    const projectId = key.slice(0, split);
    const folder = key.slice(split + 1);
    const project = get(boardProjectAtom(projectId));
    const targetsRaw = get(targetKeysAtom(key));
    const targets = targetsRaw === "" ? [] : targetsRaw.split("\n");
    if (project === undefined || targets.length === 0) return EMPTY;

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
      const opened = registry.get(lastOpenedBoardAtom);
      const onScreen =
        opened?.projectId === projectId &&
        opened.folder === folder &&
        registry.get(boardVisibleAtom);
      const now = Date.now();
      const fullDue = sizes === null || onScreen || now - lastFullAt >= BACKGROUND_FULL_MS;
      const toRead = targets.filter((ticketKey) => {
        if (fullDue) return true;
        const size = sizes.get(absPath(ticketKey)) ?? null;
        return size !== lastSize.get(ticketKey);
      });
      if (sizes !== null) {
        for (const ticketKey of targets) {
          lastSize.set(ticketKey, sizes.get(absPath(ticketKey)) ?? null);
        }
      }
      if (toRead.length === 0) return;
      if (fullDue) lastFullAt = now;

      const reads = await inBatches(toRead, READ_BATCH, async (ticketKey) => ({
        ticketKey,
        text: await files.read(project.workspaceRoot, relPath(ticketKey)).catch(() => undefined),
      }));
      if (!mounted) return;

      const prev = Option.getOrElse(
        get.self<ReadonlyMap<string, SupervisorStatusRecord>>(),
        () => EMPTY,
      );
      const next = new Map<string, SupervisorStatusRecord>();
      for (const ticketKey of targets) {
        const existing = prev.get(ticketKey);
        if (existing !== undefined) next.set(ticketKey, existing);
      }
      for (const { ticketKey, text } of reads) {
        if (text === undefined) continue;
        if (text === lastText.get(ticketKey)) continue;
        lastText.set(ticketKey, text);
        const merged = mergeSupervisorRecord(
          next.get(ticketKey),
          text === null ? null : parseSupervisorStatus(text, ticketKey),
        );
        if (merged === null) next.delete(ticketKey);
        else next.set(ticketKey, merged);
      }
      if (!sameRecords(prev, next)) get.setSelf(next);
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
    return Option.getOrElse(get.self<ReadonlyMap<string, SupervisorStatusRecord>>(), () => EMPTY);
  }).pipe(Atom.withLabel(`supervisor-statuses:${key}`)),
);
