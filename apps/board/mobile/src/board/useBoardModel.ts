import { newestAgent, ticketStatus } from "@agent-board/app/board/ticketStatus";
import { type Addition, parseAdditions } from "@agent-board/app/domain/additions";
import { type CloudRun, parseCloudRuns } from "@agent-board/app/domain/cloudRun";
import { FileTooLargeError } from "@agent-board/app/domain/storeRead";
import {
  MAX_STATUS_BYTES,
  nextSupervisorRecords,
  type SupervisorStatusRead,
  type SupervisorStatusRecord,
  supervisorStatusRelativePath,
  supervisorStatusTargets,
} from "@agent-board/app/domain/supervisorStatus";
import { parseTickets, type Ticket } from "@agent-board/app/domain/ticket";
import { stageByKey } from "@agent-board/app/domain/ticketOverlay";
import {
  countBuilders,
  countCloud,
  countSupervisors,
  joinBoard,
  supervisorTicketKeysFromFamily,
} from "@agent-board/app/state/boardModel";
import { createDriverLookup } from "@agent-board/app/providers/modelTag";
import { splitCards } from "@agent-board/app/state/cardStates";
import { useSharedBoard } from "@agent-board/app/state/useSharedBoard";
import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import { Atom } from "effect/reactivity";
import * as Result from "effect/Result";
import { useEffect, useMemo, useState } from "react";

import { BOARDS_DIR } from "@agent-board/app/domain/board";
import { inBatches } from "@agent-board/app/domain/batches";
import { engineProvidersAtom } from "../connection/engine";
import { STORE_POLL_MS } from "./boardAtoms";
import { familyThreadsAtom, inFamily, useFamilyMount } from "./family";
import { type BoardChoice, engineFilesAtom, useBoardFiles } from "./files";

// An agent waiting on its children turns Idle after a few minutes, so the cards recheck each minute.
const clockAtom = Atom.make((get): number => {
  const timer = setInterval(() => get.refreshSelf(), 60_000);
  get.addFinalizer(() => clearInterval(timer));
  return Date.now();
}).pipe(Atom.withLabel("phone-board-clock"));

const NO_TICKETS: ReadonlyArray<Ticket> = [];
const NO_RUNS: ReadonlyArray<CloudRun> = [];
const NO_ADDITIONS: ReadonlyArray<Addition> = [];
const NO_CLOUD = { live: 0, unknown: 0 };
const NO_SUPERVISORS: ReadonlyMap<string, SupervisorStatusRecord> = new Map();
const FULL_SUPERVISOR_READ_MS = 30_000;

/** The board the desktop draws, from the files and the orchestrator's thread family, with the last valid tickets kept. */
export function useBoardModel(choice: BoardChoice) {
  const files = useBoardFiles(choice.key);
  const engineFiles = useAtomValue(engineFilesAtom);
  const focused = useIsFocused();
  const ticketsText = files?.tickets ?? null;
  const parsed = useMemo(
    () => (ticketsText === null ? Result.succeed(NO_TICKETS) : parseTickets(ticketsText)),
    [ticketsText],
  );
  const [lastValid, setLastValid] = useState(NO_TICKETS);
  if (Result.isSuccess(parsed) && parsed.success !== lastValid) setLastValid(parsed.success);
  const tickets = Result.isSuccess(parsed) ? parsed.success : lastValid;
  const runsText = files?.cloudRuns ?? null;
  const parsedRuns = useMemo(
    () => (runsText === null ? NO_RUNS : parseCloudRuns(runsText).runs),
    [runsText],
  );
  const [lastRuns, setLastRuns] = useState(NO_RUNS);
  if (parsedRuns !== null && parsedRuns !== lastRuns) setLastRuns(parsedRuns);
  const cloudRuns = parsedRuns ?? lastRuns;
  const additionsText = files?.additions ?? null;
  const parsedAdditions = useMemo(
    () => (additionsText === null ? NO_ADDITIONS : parseAdditions(additionsText).items),
    [additionsText],
  );
  const [lastAdditions, setLastAdditions] = useState(NO_ADDITIONS);
  if (parsedAdditions !== null && parsedAdditions !== lastAdditions) {
    setLastAdditions(parsedAdditions);
  }
  const additions = parsedAdditions ?? lastAdditions;
  const board = choice.listed.ok ? choice.listed.board : null;
  const rootId = board?.orchestratorThreadId ?? null;
  useFamilyMount(rootId);
  const threads = useAtomValue(familyThreadsAtom(choice.project.environmentId));
  const providers = useAtomValue(engineProvidersAtom);
  const driverOf = useMemo(() => createDriverLookup(providers), [providers]);
  const now = useAtomValue(clockAtom);
  const family = useMemo(
    () => (rootId === null ? [] : (threads ?? []).filter((thread) => inFamily(thread, rootId))),
    [rootId, threads],
  );
  const supervisorTargetsKey = useMemo(
    () =>
      supervisorStatusTargets(tickets, supervisorTicketKeysFromFamily(family))
        .toSorted()
        .join("\n"),
    [tickets, family],
  );
  const [supervisorStatuses, setSupervisorStatuses] =
    useState<ReadonlyMap<string, SupervisorStatusRecord>>(NO_SUPERVISORS);
  useEffect(() => {
    if (!focused || engineFiles === null || supervisorTargetsKey === "") {
      return;
    }
    const targets = supervisorTargetsKey.split("\n");
    const split = choice.key.lastIndexOf(`/${BOARDS_DIR}/`);
    const cwd = choice.key.slice(0, split);
    const dir = choice.key.slice(split + 1);
    const lastSize = new Map<string, number | null>();
    const lastText = new Map<string, string | null>();
    let lastFullAt = 0;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const nowMs = Date.now();
      const fullDue = nowMs - lastFullAt >= FULL_SUPERVISOR_READ_MS;
      const absPaths = targets.map(
        (ticketKey) => `${cwd}/${dir}/${supervisorStatusRelativePath(ticketKey)}`,
      );
      const sizes = await engineFiles.sizes(absPaths).catch(() => null);
      if (!active) return;
      if (fullDue) lastFullAt = nowMs;
      const reads = await inBatches(
        targets.map((ticketKey, index) => ({ ticketKey, index })),
        6,
        async ({ ticketKey, index }): Promise<SupervisorStatusRead | undefined> => {
          const size = sizes?.[index];
          if (sizes !== null && size === null && lastSize.get(ticketKey) === null) {
            return undefined;
          }
          if (size != null && size > MAX_STATUS_BYTES) {
            lastSize.set(ticketKey, size);
            lastText.delete(ticketKey);
            return {
              ticketKey,
              kind: "unreadable",
              reason: "Supervisor status file exceeds 64 KB limit.",
            };
          }
          if (
            !fullDue &&
            sizes !== null &&
            lastSize.has(ticketKey) &&
            lastSize.get(ticketKey) === size
          ) {
            return undefined;
          }
          try {
            const text = await engineFiles.read(
              cwd,
              `${dir}/${supervisorStatusRelativePath(ticketKey)}`,
            );
            if (sizes !== null) lastSize.set(ticketKey, size ?? null);
            if (lastText.has(ticketKey) && lastText.get(ticketKey) === text) return undefined;
            lastText.set(ticketKey, text);
            return text === null
              ? { ticketKey, kind: "missing" }
              : { ticketKey, kind: "text", text };
          } catch (error) {
            if (error instanceof FileTooLargeError) {
              if (sizes !== null) lastSize.set(ticketKey, size ?? null);
              lastText.delete(ticketKey);
              return { ticketKey, kind: "unreadable", reason: error.message };
            }
            return undefined;
          }
        },
      );
      if (!active) return;
      const updates = reads.filter((entry): entry is SupervisorStatusRead => entry !== undefined);
      setSupervisorStatuses((prev) => {
        const { next, changed } = nextSupervisorRecords(prev, targets, updates);
        return changed ? next : prev;
      });
      if (active) timer = setTimeout(() => void poll(), STORE_POLL_MS);
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [focused, engineFiles, choice.key, supervisorTargetsKey]);
  const activeSupervisorStatuses =
    supervisorTargetsKey === "" ? NO_SUPERVISORS : supervisorStatuses;
  // The unsplit model: the builder cap counts live agents on archived cards too, as the desktop's does.
  const joined = useMemo(
    () =>
      rootId !== null && threads === undefined
        ? null
        : joinBoard({
            tickets,
            family,
            cloudRuns,
            orchestratorThreadId: rootId ?? "",
            driverOf,
            supervisorStatuses: activeSupervisorStatuses,
          }),
    [tickets, threads, family, cloudRuns, rootId, driverOf, activeSupervisorStatuses],
  );
  const model = useSharedBoard(joined);
  const stages = useMemo(
    () =>
      stageByKey(
        model === null
          ? tickets
          : Object.values(model.lanes)
              .flat()
              .map((view) => view.ticket),
      ),
    [model, tickets],
  );
  const split = useMemo(
    () =>
      model === null
        ? null
        : splitCards(model, board?.freeAgents ?? [], board?.cardStates ?? {}, now),
    [model, board, now],
  );
  const builders = useMemo(
    () => (model === null ? 0 : countBuilders(model, rootId ?? "")),
    [model, rootId],
  );
  const supervisors = useMemo(() => (model === null ? 0 : countSupervisors(model)), [model]);
  const cloud = useMemo(() => (model === null ? NO_CLOUD : countCloud(model, now)), [model, now]);
  return {
    files,
    failure: Result.isFailure(parsed) ? parsed.failure : null,
    tickets,
    additions,
    stages,
    split,
    builders,
    supervisors,
    cloud,
    now,
  };
}

export const cardStatus = (agents: Parameters<typeof ticketStatus>[0], now: number) => ({
  status: ticketStatus(agents, now),
  newest: newestAgent(agents),
});
