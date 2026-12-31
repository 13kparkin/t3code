import type { ArtifactListing } from "../domain/artifactListing";
import { type ArtifactIndex, indexArtifacts } from "../domain/artifact";
import {
  type Artifact,
  artifactFrom,
  type FolderTree,
  listFolders,
  treeOf,
  treePaths,
  unlistedFolders,
} from "../store/artifacts";
import type { ProjectFiles } from "../store/boardFiles";

export interface BoardListing {
  readonly index: ArtifactIndex<Artifact>;
  /** Every folder has been listed once, so a missing file is really missing. */
  readonly complete: boolean;
}

/** The folders whose files are on screen, by path under the board folder. */
export interface FoldersOnScreen {
  /** Listed with everything under them. */
  readonly deep: ReadonlyArray<string>;
  /** Listed on their own. */
  readonly shallow: ReadonlyArray<string>;
}

const HOST_PAUSE_MS = 2_000;
const ENGINE_PAUSE_MS = 5_000;
/** A pass waits this many times what it cost, so listing takes at most a tenth of the time. */
const PAUSE_PER_COST = 9;
const HOST_TRIES = 3;
const HOST_RETRY_MS = 60_000;
const TOP_FOLDERS_MS = 30_000;
/** Folders the first walk lists before it looks again at what is on screen. */
const WALK_STEP = 64;
const SLICE_MS = 8;

const breathe = () => new Promise((resolve) => setTimeout(resolve));

/** Runs the work a few milliseconds at a time, so a big store never holds a frame. */
async function inSlices<T>(work: Generator<void, T>): Promise<T> {
  let until = performance.now() + SLICE_MS;
  for (;;) {
    const step = work.next();
    if (step.done === true) return step.value;
    if (performance.now() < until) continue;
    await breathe();
    until = performance.now() + SLICE_MS;
  }
}

/**
 * Keeps a board's artifacts current until `signal` aborts. The host lists them with one script. When
 * it cannot, the engine lists one folder at a time: the whole store once, and then only the folders
 * on screen and the top ones.
 */
export function watchArtifacts(ports: {
  readonly target: { readonly workspaceRoot: string; readonly folder: string };
  readonly files: Pick<ProjectFiles, "list">;
  readonly listOnHost: (token: string | null) => Promise<ArtifactListing | null>;
  readonly onScreen: () => FoldersOnScreen;
  /** False while nobody sees the board, which pauses listing until `wake`. */
  readonly active: () => boolean;
  readonly held: BoardListing | null;
  readonly publish: (listing: BoardListing) => void;
  readonly signal: AbortSignal;
}) {
  const { target, files, signal } = ports;
  const create = artifactFrom(target);
  let held = ports.held;
  let token: string | null = null;
  let tree: FolderTree | null = null;
  let hostMisses = 0;
  let hostTriedAt = -Infinity;
  let topListedAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let woken = false;

  const show = async (paths: ReadonlyArray<string>, complete: boolean) => {
    const index = await inSlices(indexArtifacts(paths, held?.index ?? null, create));
    if (signal.aborted || (held?.index === index && held.complete === complete)) return;
    held = { index, complete };
    ports.publish(held);
  };

  const listOnHost = async (): Promise<boolean> => {
    const now = performance.now();
    if (hostMisses >= HOST_TRIES && now - hostTriedAt < HOST_RETRY_MS) return false;
    hostTriedAt = now;
    const answer = await ports.listOnHost(token).catch(() => null);
    if (answer === null) {
      hostMisses += 1;
      return false;
    }
    hostMisses = 0;
    tree = null;
    token = answer.token;
    if (answer.paths !== null) {
      await show(
        answer.paths.split("\n").filter((path) => path !== ""),
        true,
      );
    }
    return true;
  };

  const listOnEngine = async (): Promise<boolean> => {
    // The next host answer has to carry the whole list, because this one moves away from its token.
    token = null;
    tree ??= held?.complete === true ? treeOf(held.index.byPath.keys()) : new Map();
    const known = tree;
    const { deep, shallow } = ports.onScreen();
    const wanted = new Set([
      ...deep.flatMap((folder) => [
        folder,
        ...[...known.keys()].filter((path) => path.startsWith(`${folder}/`)),
      ]),
      ...shallow,
    ]);
    const now = performance.now();
    if (now - topListedAt >= TOP_FOLDERS_MS) {
      topListedAt = now;
      for (const folder of ["", ...(known.get("")?.folders ?? [])]) wanted.add(folder);
    }
    const walk = unlistedFolders(known).filter((folder) => !wanted.has(folder));
    await listFolders(files, target, known, [...wanted, ...walk.slice(0, WALK_STEP)], signal);
    const complete = unlistedFolders(known).length === 0;
    if (complete || walk.length === 0) await show(treePaths(known), complete);
    return complete;
  };

  const round = async () => {
    running = true;
    woken = false;
    const started = performance.now();
    let pause = HOST_PAUSE_MS;
    let cost = 0;
    try {
      const answered = await listOnHost();
      let finished = true;
      if (!answered && !signal.aborted) {
        pause = ENGINE_PAUSE_MS;
        const engineStarted = performance.now();
        finished = await listOnEngine();
        cost = performance.now() - engineStarted;
      } else cost = performance.now() - started;
      if (!finished) pause = cost = 0;
      if (finished && held !== null) {
        performance.mark("board:artifacts-listed", {
          detail: { files: held.index.byPath.size, ms: performance.now() - started },
        });
      }
    } catch {
      // The last list stays up until the next pass answers.
    }
    running = false;
    schedule(woken ? 0 : Math.max(pause, PAUSE_PER_COST * cost));
  };
  const schedule = (ms: number) => {
    clearTimeout(timer);
    if (!signal.aborted && ports.active()) timer = setTimeout(() => void round(), ms);
  };
  signal.addEventListener("abort", () => clearTimeout(timer));
  schedule(0);
  const wake = () => {
    if (running) woken = true;
    else schedule(0);
  };
  return {
    wake,
    /** Lists newly opened folders at once. The host's list already holds them. */
    foldersChanged: () => {
      if (tree !== null) wake();
    },
  };
}
