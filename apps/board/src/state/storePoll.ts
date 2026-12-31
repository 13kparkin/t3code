import { FILESYSTEM_METADATA_BATCH_LIMIT } from "@t3tools/contracts/filesystem";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Atom } from "effect/reactivity";

import { inBatches } from "../domain/batches";
import { boardEngine } from "./boards";

/** The wait between the end of one round and the start of the next. */
const ROUND_MS = 3_000;
/** The same wait while an answer the user sent is not in the file yet. */
const ANSWER_MS = 1_000;

type FileSizes = ReadonlyMap<string, number | null>;

export interface PolledBoard {
  readonly environmentId: EnvironmentId;
  /** The absolute paths to size before each round. */
  readonly paths: ReadonlyArray<string>;
  /** Reads what changed. The sizes are by path, null when the engine did not answer. It never rejects. */
  readonly round: (sizes: FileSizes | null) => Promise<void>;
}

/** Whole boards, so one board's sizes always come from one call. */
function sizeBatches(boards: Iterable<PolledBoard>) {
  const batches: Array<{ environmentId: EnvironmentId; boards: PolledBoard[]; paths: string[] }> =
    [];
  for (const board of boards) {
    const open = batches.findLast((batch) => batch.environmentId === board.environmentId);
    if (
      open === undefined ||
      open.paths.length + board.paths.length > FILESYSTEM_METADATA_BATCH_LIMIT
    ) {
      batches.push({
        environmentId: board.environmentId,
        boards: [board],
        paths: [...board.paths],
      });
    } else {
      open.boards.push(board);
      open.paths.push(...board.paths);
    }
  }
  return batches;
}

function createStorePoll(
  sizesOf: (
    environmentId: EnvironmentId,
    paths: ReadonlyArray<string>,
  ) => Promise<ReadonlyArray<number | null>>,
) {
  const boards = new Set<PolledBoard>();
  let answersAwaited = 0;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const schedule = () => {
    clearTimeout(timer);
    if (running || boards.size === 0) return;
    timer = setTimeout(() => void runRound(), answersAwaited > 0 ? ANSWER_MS : ROUND_MS);
  };
  const runRound = async () => {
    running = true;
    for (const batch of sizeBatches(boards)) {
      const sizes = await sizesOf(batch.environmentId, batch.paths).then(
        (found) => new Map(batch.paths.map((path, index) => [path, found[index] ?? null])),
        () => null,
      );
      await inBatches(batch.boards, batch.boards.length, async (board) => {
        if (boards.has(board)) await board.round(sizes);
      });
    }
    running = false;
    schedule();
  };

  return {
    /** Adds a board to every later round, until the returned function runs. */
    add: (board: PolledBoard) => {
      boards.add(board);
      if (boards.size === 1) schedule();
      return () => void boards.delete(board);
    },
    /** Shortens the wait between rounds until the returned function runs. */
    awaitAnswer: () => {
      answersAwaited += 1;
      schedule();
      return () => {
        answersAwaited -= 1;
      };
    },
  };
}

/** The one loop that reads every mounted board's store files. A round starts only after the last one ends. */
export const storePollAtom = Atom.make((get) =>
  createStorePoll((environmentId, paths) => boardEngine(get.registry, environmentId).sizes(paths)),
).pipe(Atom.withLabel("store-poll"));
