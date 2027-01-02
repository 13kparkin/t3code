import { newestAgent, ticketStatus } from "@agent-board/app/board/ticketStatus";
import { type Addition, parseAdditions } from "@agent-board/app/domain/additions";
import { type CloudRun, parseCloudRuns } from "@agent-board/app/domain/cloudRun";
import { parseTickets, type Ticket } from "@agent-board/app/domain/ticket";
import { stageByKey } from "@agent-board/app/domain/ticketOverlay";
import { countBuilders, countCloud, joinBoard } from "@agent-board/app/state/boardModel";
import { createDriverLookup } from "@agent-board/app/providers/modelTag";
import { splitCards } from "@agent-board/app/state/cardStates";
import { useSharedBoard } from "@agent-board/app/state/useSharedBoard";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import * as Result from "effect/Result";
import { useMemo, useState } from "react";

import { engineProvidersAtom } from "../connection/engine";
import { familyThreadsAtom, inFamily, useFamilyMount } from "./family";
import { type BoardChoice, useBoardFiles } from "./files";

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

/** The board the desktop draws, from the files and the orchestrator's thread family, with the last valid tickets kept. */
export function useBoardModel(choice: BoardChoice) {
  const files = useBoardFiles(choice.key);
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
  // The unsplit model: the builder cap counts live agents on archived cards too, as the desktop's does.
  const joined = useMemo(
    () =>
      rootId !== null && threads === undefined
        ? null
        : joinBoard({
            tickets,
            family:
              rootId === null ? [] : (threads ?? []).filter((thread) => inFamily(thread, rootId)),
            cloudRuns,
            orchestratorThreadId: rootId ?? "",
            driverOf,
          }),
    [tickets, threads, cloudRuns, rootId, driverOf],
  );
  const model = useSharedBoard(joined);
  const stages = useMemo(() => stageByKey(tickets), [tickets]);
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
  const cloud = useMemo(() => (model === null ? NO_CLOUD : countCloud(model, now)), [model, now]);
  return {
    files,
    failure: Result.isFailure(parsed) ? parsed.failure : null,
    tickets,
    additions,
    stages,
    split,
    builders,
    cloud,
    now,
  };
}

export const cardStatus = (agents: Parameters<typeof ticketStatus>[0], now: number) => ({
  status: ticketStatus(agents, now),
  newest: newestAgent(agents),
});
