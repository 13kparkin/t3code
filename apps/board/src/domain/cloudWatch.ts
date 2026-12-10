import type { CloudRun } from "./cloudRun";

/** What the app sends the orchestrator when run branches move. */
export const MOVED_MESSAGE = "Cloud runs moved:";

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

export const movedMessage = (runs: ReadonlyArray<CloudRun>) =>
  `${MOVED_MESSAGE} ${runs.map((run) => `${run.ticket}/${run.id}`).join(", ")}.`;
