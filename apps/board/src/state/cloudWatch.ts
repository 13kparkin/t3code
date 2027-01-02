import { Atom } from "effect/reactivity";

import { engineBridge } from "../connection/bridge";
import { type CloudRun, parseCloudRuns } from "../domain/cloudRun";
import {
  movedBranches,
  movedMessage,
  newlyUnknown,
  parseHeads,
  unknownMessage,
} from "../domain/cloudWatch";
import { boardStoreAtom } from "./orchestrator";
import { messageOrchestrator } from "./orchestratorMessage";
import { activeBoardsAtom } from "./roleTargets";
import { supervisorStatusesAtom } from "./supervisorStatus";

const WATCH_MS = 60_000;

type LabRun = CloudRun & { readonly lab: string };

const isLiveLabRun = (run: CloudRun): run is LabRun =>
  (run.state === "starting" || run.state === "running") && run.lab !== undefined;

/** Every board's starting or running cloud runs that name a lab branch (orchestrator and supervised). */
const liveLabRunsAtom = Atom.make((get) =>
  get(activeBoardsAtom).flatMap(({ project, listed }) => {
    const key = `${project.id}/${listed.folder}`;
    const text = get(boardStoreAtom(key))?.cloudRuns ?? null;
    const runs = (text === null ? null : parseCloudRuns(text).runs) ?? [];
    const live = runs.filter(isLiveLabRun);
    const statuses = get(supervisorStatusesAtom(key));
    const supervised = [...statuses.values()].flatMap((record) =>
      (record.status?.cloudRuns ?? []).filter(isLiveLabRun),
    );
    return live.length === 0 && supervised.length === 0
      ? []
      : [
          {
            project,
            orchestratorThreadId: listed.board.orchestratorThreadId,
            runs: live,
            supervised,
          },
        ];
  }),
).pipe(Atom.withLabel("cloud-live-lab-runs"));

/** When the watcher last saw each lab branch move, which the cloud cards read as last activity. */
export const cloudMovesAtom = Atom.make<ReadonlyMap<string, string>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("cloud-moves"),
);

/**
 * Looks at the live runs' lab branches about once a minute with `git ls-remote`, and wakes a
 * board's orchestrator only when one of its branches moved or a run had no activity for 25 minutes.
 * No model runs and nothing listens inbound.
 */
export const cloudWatchAtom = Atom.make((get) => {
  get.mount(liveLabRunsAtom);
  let heads: ReadonlyMap<string, string> = new Map();
  let reported: ReadonlyMap<string, number> = new Map();
  const tick = async () => {
    const boards = get.registry.get(liveLabRunsAtom);
    const branches = [
      ...new Set(
        boards.flatMap((board) => [
          ...board.runs.map((run) => run.lab),
          ...board.supervised.map((run) => run.lab),
        ]),
      ),
    ];
    if (branches.length === 0) return;
    const stdout = await engineBridge.labHeads(branches);
    if (stdout === null) return;
    const seen = parseHeads(stdout);
    const moved = new Set(movedBranches(heads, seen));
    heads = seen;
    if (moved.size > 0) {
      const at = new Date().toISOString();
      get.registry.update(
        cloudMovesAtom,
        (last) => new Map([...last, ...[...moved].map((branch) => [branch, at] as const)]),
      );
    }
    const moves = get.registry.get(cloudMovesAtom);
    for (const { project, orchestratorThreadId, runs } of boards) {
      if (orchestratorThreadId === null || runs.length === 0) continue;
      const send = (text: string) =>
        messageOrchestrator(get.registry, project.environmentId, orchestratorThreadId, () =>
          Promise.resolve(text),
        );
      const changed = runs.filter((run) => moved.has(run.lab));
      if (changed.length > 0) void send(movedMessage(changed));
      const look = newlyUnknown(runs, moves, reported, Date.now());
      if (look.unknown.length === 0) continue;
      reported = look.reported;
      void send(unknownMessage(look.unknown))
        .catch(String)
        .then((failure) => {
          if (failure === null) return;
          // Forget a failed or thrown send, so the next look tries again.
          const failed = new Set(look.unknown.map((run) => run.lab));
          reported = new Map([...reported].filter(([lab]) => !failed.has(lab)));
        });
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), WATCH_MS);
  get.addFinalizer(() => clearInterval(timer));
}).pipe(Atom.withLabel("cloud-watch"));
