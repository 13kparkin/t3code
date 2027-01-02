import {
  BOARD_FILE,
  BOARDS_DIR,
  type ListedBoard,
  parseBoardForLoad,
} from "@agent-board/app/domain/board";
import { CLOUD_RUNS_FILE } from "@agent-board/app/domain/cloudRun";
import {
  createStoreReader,
  type OversizeFile,
  sameOversize,
} from "@agent-board/app/domain/storeRead";
import { inBatches } from "@agent-board/app/domain/batches";
import { Atom, type AtomRegistry } from "effect/reactivity";

export const STORE_POLL_MS = 3_000;

const STORE_FILE_NAMES = {
  tickets: "tickets.json",
  decisions: "decisions.tsv",
  forYou: "foryou.jsonl",
  cloudRuns: CLOUD_RUNS_FILE,
  additions: "additions.json",
};
const NAMES = Object.values(STORE_FILE_NAMES);
/** Read every round. The decisions and For you files only grow, so their size shows every change. */
const EDITED_IN_PLACE = ["tickets", "cloudRuns", "additions"] as const;
const FULL_READ_MS = 30_000;
/** Engine reads in flight at once. */
export const READ_BATCH = 8;

export interface ProjectFiles {
  /** Entries under a project-relative directory, or null when it does not exist. */
  readonly list: (
    cwd: string,
    directory: string,
  ) => Promise<ReadonlyArray<{ readonly path: string; readonly kind: string }> | null>;
  /** The file's text, or null when it does not exist. */
  readonly read: (cwd: string, path: string) => Promise<string | null>;
  /** Each absolute path's size in bytes, or null for one that is missing. */
  readonly sizes: (paths: ReadonlyArray<string>) => Promise<ReadonlyArray<number | null>>;
}

export interface StoreFiles {
  readonly tickets: string | null;
  readonly decisions: string | null;
  readonly forYou: string | null;
  readonly cloudRuns: string | null;
  readonly additions: string | null;
  readonly oversize: ReadonlyArray<OversizeFile>;
}

export const boardKey = (cwd: string, folder: string) => `${cwd}/${BOARDS_DIR}/${folder}`;

const errorOf = (cause: unknown) => (cause instanceof Error ? cause : new Error(String(cause)));

async function readBoard(
  files: Pick<ProjectFiles, "read">,
  cwd: string,
  folder: string,
): Promise<ListedBoard | null> {
  const text = await files.read(cwd, `${BOARDS_DIR}/${folder}/${BOARD_FILE}`);
  return text === null ? null : { ...parseBoardForLoad(text), folder };
}

/** Each project's boards by folder, in the projects' order, or why that project could not be read. */
export async function listBoards(
  files: Pick<ProjectFiles, "list" | "read">,
  cwds: ReadonlyArray<string>,
): Promise<ReadonlyArray<ReadonlyArray<ListedBoard> | Error>> {
  const projects = await inBatches(cwds, READ_BATCH, (cwd) =>
    files.list(cwd, BOARDS_DIR).catch(errorOf),
  );
  const folders = projects.flatMap((entries, at) =>
    entries === null || entries instanceof Error
      ? []
      : entries.flatMap(({ path, kind }) =>
          kind === "directory" ? [{ at, folder: path.slice(path.lastIndexOf("/") + 1) }] : [],
        ),
  );
  const boards = await inBatches(folders, READ_BATCH, async ({ at, folder }) => ({
    at,
    board: await readBoard(files, cwds[at] ?? "", folder).catch(errorOf),
  }));
  return projects.map((entries, at) => {
    if (entries instanceof Error) return entries;
    const listed: ListedBoard[] = [];
    for (const { at: owner, board } of boards) {
      if (owner !== at || board === null) continue;
      if (board instanceof Error) return board;
      listed.push(board);
    }
    return listed.toSorted((a, b) => a.folder.localeCompare(b.folder));
  });
}

const sameFiles = (left: StoreFiles | null, right: StoreFiles) =>
  left !== null &&
  left.tickets === right.tickets &&
  left.decisions === right.decisions &&
  left.forYou === right.forYou &&
  left.cloudRuns === right.cloudRuns &&
  left.additions === right.additions &&
  sameOversize(left.oversize, right.oversize);

/**
 * `poll(key)` reads the board's changed files every few seconds while mounted and the app is active.
 * `files(key)` keeps the last read, so a blurred tab and the For you badge show it without polling.
 */
export function createBoardStore(
  filesAtom: Atom.Atom<ProjectFiles | null>,
  activeAtom: Atom.Atom<boolean>,
  onBoardChange?: (registry: AtomRegistry.AtomRegistry, key: string) => void,
) {
  const files = Atom.family((key: string) =>
    Atom.make<StoreFiles | null>(null).pipe(
      Atom.keepAlive,
      Atom.withLabel(`phone-board-files:${key}`),
    ),
  );
  const poll = Atom.family((key: string) =>
    Atom.make((get) => {
      const project = get(filesAtom);
      if (project === null || !get(activeAtom)) return;
      const split = key.lastIndexOf(`/${BOARDS_DIR}/`);
      const cwd = key.slice(0, split);
      const dir = key.slice(split + 1);
      const readStore = createStoreReader(STORE_FILE_NAMES, (name) =>
        project.read(cwd, `${dir}/${name}`),
      );
      const boardPath = `${key}/${BOARD_FILE}`;
      const paths = [...NAMES.map((name) => `${key}/${name}`), boardPath];
      let boardSize: number | null | undefined;
      const sizesNow = () =>
        project.sizes(paths).then(
          (sizes) => {
            const nextBoardSize = sizes[NAMES.length] ?? null;
            if (boardSize === undefined) boardSize = nextBoardSize;
            else if (nextBoardSize !== boardSize) {
              boardSize = nextBoardSize;
              onBoardChange?.(get.registry, key);
            }
            return new Map(NAMES.map((name, at) => [name, sizes[at] ?? null]));
          },
          () => null,
        );
      let current = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      // The next round waits for this one, so a slow link never stacks reads.
      const refresh = (sizes: Awaited<ReturnType<typeof sizesNow>>) =>
        readStore(get.registry.get(files(key)), sizes, {
          always: EDITED_IN_PLACE,
          fullMs: FULL_READ_MS,
          now: Date.now(),
        })
          .then((settled) => {
            if (!current || settled === null) return;
            if (!sameFiles(get.registry.get(files(key)), settled.files)) {
              get.registry.set(files(key), settled.files);
            }
          })
          .then(() => {
            if (current) {
              timer = setTimeout(() => void sizesNow().then(refresh), STORE_POLL_MS);
            }
          });
      void refresh(null);
      get.addFinalizer(() => {
        current = false;
        clearTimeout(timer);
      });
    }).pipe(Atom.withLabel(`phone-board-poll:${key}`)),
  );
  return { files, poll };
}
