import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import * as Result from "effect/Result";
import { useMemo, useState } from "react";

import { applyOverlay, type Overlay, parseOverlay } from "../domain/ticketOverlay";
import { type Addition, type ParsedAdditions, parseAdditions } from "../domain/additions";
import { type Doc, parseDocs } from "../domain/board";
import {
  CLOUD_RUNS_FILE,
  type CloudRun,
  type ParsedCloudRuns,
  parseCloudRuns,
} from "../domain/cloudRun";
import { withMoves } from "../domain/cloudWatch";
import { type OversizeFile, oversizeNotices } from "../domain/storeRead";
import { parseTickets, type Ticket, type TicketsIssue } from "../domain/ticket";
import { type OrchestratorStats, orchestratorStats } from "../orchestrator/brief";
import type { ValidBoard } from "../store/boardFiles";
import { type BoardModel, joinBoard } from "./boardModel";
import { useSharedBoard } from "./useSharedBoard";
import { useDriverOf, useThreadFamily } from "./family";
import { cloudMovesAtom } from "./cloudWatch";
import { boardStoreAtom } from "./orchestrator";
import { supervisorStatusesAtom } from "./supervisorStatus";

const NO_FILES = {
  tickets: null,
  forYou: null,
  decisions: null,
  additions: null,
  details: null,
  docs: null,
  cloudRuns: null,
  preferences: null,
  oversize: [],
};
const NO_OVERLAY: Overlay = {};
const NO_TICKETS: ReadonlyArray<Ticket> = [];
const NO_ITEMS: ReadonlyArray<Addition> = [];
const NO_ADDITIONS: ParsedAdditions = { items: NO_ITEMS, problems: [] };
const NO_DOCS: ReadonlyArray<Doc> = [];
const NO_RUNS: ReadonlyArray<CloudRun> = [];
const NO_CLOUD: ParsedCloudRuns = { runs: NO_RUNS, problems: [] };

export interface BoardView {
  readonly model: BoardModel;
  /** Why `tickets.json` could not be read in full. The model keeps the last tickets that could. */
  readonly issue: TicketsIssue | null;
  /** The orchestrator card's numbers. Its ticket counts come from the same tickets the lanes show. */
  readonly stats: OrchestratorStats;
  readonly decisions: string | null;
  /** Every readable `additions.json` item, hidden ones too. A file that stops parsing keeps the last items. */
  readonly additions: ReadonlyArray<Addition>;
  readonly overlay: Overlay;
  /** The orchestrator's `docs.json`, or `board.json` docs while it is missing. A file that stops parsing keeps the last docs. */
  readonly docs: ReadonlyArray<Doc>;
  readonly oversize: ReadonlyArray<OversizeFile & { readonly notice: string }>;
}

/** The board's tickets joined with its orchestrator's agents. */
export function useBoardView(project: EnvironmentProject, listed: ValidBoard): BoardView {
  const { board } = listed;
  const files = useAtomValue(boardStoreAtom(`${project.id}/${listed.folder}`)) ?? NO_FILES;
  const parsed = useMemo(
    () => (files.tickets === null ? Result.succeed(NO_TICKETS) : parseTickets(files.tickets)),
    [files.tickets],
  );
  const [lastValid, setLastValid] = useState(NO_TICKETS);
  if (Result.isSuccess(parsed) && parsed.success !== lastValid) setLastValid(parsed.success);
  const rawTickets = Result.isSuccess(parsed) ? parsed.success : lastValid;

  const parsedOverlay = useMemo(
    () => (files.details === null ? Result.succeed(NO_OVERLAY) : parseOverlay(files.details)),
    [files.details],
  );
  const [lastOverlay, setLastOverlay] = useState(NO_OVERLAY);
  if (Result.isSuccess(parsedOverlay) && parsedOverlay.success !== lastOverlay) {
    setLastOverlay(parsedOverlay.success);
  }
  const overlay = Result.isSuccess(parsedOverlay) ? parsedOverlay.success : lastOverlay;
  const tickets = useMemo(() => applyOverlay(rawTickets, overlay), [rawTickets, overlay]);

  const parsedAdditions = useMemo(
    () => (files.additions === null ? NO_ADDITIONS : parseAdditions(files.additions)),
    [files.additions],
  );
  const [lastAdditions, setLastAdditions] = useState(NO_ITEMS);
  if (parsedAdditions.items !== null && parsedAdditions.items !== lastAdditions) {
    setLastAdditions(parsedAdditions.items);
  }
  const parsedDocs = useMemo(
    () => (files.docs === null ? Result.succeed(board.docs ?? NO_DOCS) : parseDocs(files.docs)),
    [files.docs, board.docs],
  );
  const [lastDocs, setLastDocs] = useState(NO_DOCS);
  if (Result.isSuccess(parsedDocs) && parsedDocs.success !== lastDocs) {
    setLastDocs(parsedDocs.success);
  }
  const stats = useMemo(
    () => orchestratorStats(files, board.builderCap),
    [files, board.builderCap],
  );

  const parsedCloud = useMemo(
    () => (files.cloudRuns === null ? NO_CLOUD : parseCloudRuns(files.cloudRuns)),
    [files.cloudRuns],
  );
  const [lastRuns, setLastRuns] = useState(NO_RUNS);
  if (parsedCloud.runs !== null && parsedCloud.runs !== lastRuns) setLastRuns(parsedCloud.runs);
  const moves = useAtomValue(cloudMovesAtom);
  const cloudRuns = useMemo(
    () => withMoves(parsedCloud.runs ?? lastRuns, moves),
    [parsedCloud.runs, lastRuns, moves],
  );
  const hasTickets =
    files.tickets !== null && (Result.isSuccess(parsed) || lastValid !== NO_TICKETS);
  const strayRuns = useMemo(() => {
    if (!hasTickets) return [];
    const ticketKeys = new Set(tickets.map((ticket) => ticket.key));
    return cloudRuns
      .filter((run) => !ticketKeys.has(run.ticket))
      .map((run) => `${CLOUD_RUNS_FILE} "${run.id}" names no ticket on the board: ${run.ticket}`);
  }, [hasTickets, tickets, cloudRuns]);
  const shownStats = useMemo(
    () => ({
      ...stats,
      problems: [
        ...stats.problems,
        ...parsedAdditions.problems,
        ...parsedCloud.problems,
        ...strayRuns.slice(0, 5),
        ...(Result.isFailure(parsedOverlay) ? [parsedOverlay.failure.message] : []),
        ...(Result.isFailure(parsedDocs) ? [parsedDocs.failure.message] : []),
      ],
    }),
    [stats, parsedAdditions, parsedCloud, strayRuns, parsedOverlay, parsedDocs],
  );

  const family = useThreadFamily(project.environmentId, board.orchestratorThreadId);
  const supervisorStatuses = useAtomValue(supervisorStatusesAtom(`${project.id}/${listed.folder}`));
  const driverOf = useDriverOf();
  const joined = useMemo(
    () =>
      joinBoard({
        tickets,
        family,
        cloudRuns,
        orchestratorThreadId: board.orchestratorThreadId ?? "",
        driverOf,
        supervisorStatuses,
        cloudMoves: moves,
      }),
    [tickets, family, cloudRuns, board.orchestratorThreadId, driverOf, supervisorStatuses, moves],
  );
  const model = useSharedBoard(joined);
  const oversize = useMemo(() => oversizeNotices(files), [files]);
  return {
    model,
    issue: Result.isFailure(parsed) ? parsed.failure : null,
    stats: shownStats,
    decisions: files.decisions,
    additions: parsedAdditions.items ?? lastAdditions,
    overlay,
    docs: Result.isSuccess(parsedDocs) ? parsedDocs.success : lastDocs,
    oversize,
  };
}
