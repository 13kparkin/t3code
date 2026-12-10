import { type CloudRun, UNKNOWN_AFTER_MS } from "./cloudRun";

/** What the app sends the orchestrator when run branches move. */
export const MOVED_MESSAGE = "Cloud runs moved:";

/** What the app sends the orchestrator once when a run has had no activity for 25 minutes. */
export const UNKNOWN_MESSAGE = "Cloud runs unknown:";

/** `git ls-remote --heads` output, as each branch's head. */
export function parseHeads(stdout: string): ReadonlyMap<string, string> {
  const heads = new Map<string, string>();
  for (const line of stdout.split("\n")) {
    const match = /^([0-9a-f]{40,64})\trefs\/heads\/(\S+)$/.exec(line.trim());
    if (match?.[1] !== undefined && match[2] !== undefined) heads.set(match[2], match[1]);
  }
  return heads;
}

/**
 * The branches whose head changed between two looks. A branch seen for the first time only sets
 * its baseline, so an app restart wakes nobody; the orchestrator's hourly check covers that gap.
 */
export const movedBranches = (
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): ReadonlyArray<string> =>
  [...after].flatMap(([branch, head]) => {
    const was = before.get(branch);
    return was !== undefined && was !== head ? [branch] : [];
  });

/** A running run's last activity is its own last push, or a later move the watcher saw on its lab branch. */
export const withMoves = (
  runs: ReadonlyArray<CloudRun>,
  movedAt: ReadonlyMap<string, string>,
): ReadonlyArray<CloudRun> =>
  runs.map((run) => {
    const moved = run.lab === undefined ? undefined : movedAt.get(run.lab);
    return run.state === "running" &&
      moved !== undefined &&
      Date.parse(moved) > Date.parse(run.activeAt)
      ? { ...run, activeAt: moved }
      : run;
  });

/**
 * The live runs with no activity for 25 minutes that have not been sent since that activity.
 * `moves` is when the watcher saw each lab branch move. `reported` holds the activity time already
 * sent for each lab branch, because run ids repeat across boards.
 */
export function newlyUnknown(
  runs: ReadonlyArray<CloudRun>,
  moves: ReadonlyMap<string, string>,
  reported: ReadonlyMap<string, number>,
  now: number,
) {
  const next = new Map(reported);
  const unknown = runs.filter((run) => {
    if ((run.state !== "starting" && run.state !== "running") || run.lab === undefined) {
      return false;
    }
    // `checkedAt` does not count, because the orchestrator moves it with nothing new from the run.
    const times = [
      run.startedAt,
      run.state === "running" ? run.activeAt : undefined,
      moves.get(run.lab),
    ].map((time) => Date.parse(time ?? ""));
    // A run writes its own commit dates. Capping a future one at `now` would read as fresh forever.
    const active = Math.max(0, ...times.filter((time) => time <= now));
    if (now - active <= UNKNOWN_AFTER_MS || active <= (next.get(run.lab) ?? 0)) return false;
    next.set(run.lab, active);
    return true;
  });
  return { unknown, reported: next };
}

const naming = (message: string, runs: ReadonlyArray<CloudRun>) =>
  `${message} ${runs.map((run) => `${run.ticket}/${run.id}`).join(", ")}.`;

export const movedMessage = (runs: ReadonlyArray<CloudRun>) => naming(MOVED_MESSAGE, runs);

export const unknownMessage = (runs: ReadonlyArray<CloudRun>) => naming(UNKNOWN_MESSAGE, runs);
