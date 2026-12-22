import {
  BOARD_FILE,
  BOARDS_DIR,
  type ListedBoard,
  parseBoard,
} from "@agent-board/app/domain/board";
import { CLOUD_RUNS_FILE } from "@agent-board/app/domain/cloudRun";
import {
  type OversizeFile,
  sameOversize,
  settleStoreFile,
} from "@agent-board/app/domain/storeRead";
import * as Result from "effect/Result";
import { Atom } from "effect/reactivity";

export const STORE_POLL_MS = 3_000;

export interface ProjectFiles {
  /** Entries under a project-relative directory, or null when it does not exist. */
  readonly list: (
    cwd: string,
    directory: string,
  ) => Promise<ReadonlyArray<{ readonly path: string; readonly kind: string }> | null>;
  /** The file's text, or null when it does not exist. */
  readonly read: (cwd: string, path: string) => Promise<string | null>;
}

export interface StoreFiles {
  readonly tickets: string | null;
  readonly decisions: string | null;
  readonly forYou: string | null;
  readonly cloudRuns: string | null;
  readonly oversize: ReadonlyArray<OversizeFile>;
}

export const boardKey = (cwd: string, folder: string) => `${cwd}/${BOARDS_DIR}/${folder}`;

export async function listBoards(
  files: ProjectFiles,
  cwd: string,
): Promise<ReadonlyArray<ListedBoard>> {
  const entries = (await files.list(cwd, BOARDS_DIR)) ?? [];
  const listed: Array<ListedBoard> = [];
  for (const { path, kind } of entries) {
    if (kind !== "directory") continue;
    const folder = path.slice(path.lastIndexOf("/") + 1);
    const text = await files.read(cwd, `${BOARDS_DIR}/${folder}/${BOARD_FILE}`);
    if (text === null) continue;
    const parsed = parseBoard(text);
    listed.push(
      Result.isSuccess(parsed)
        ? { ok: true, folder, board: parsed.success }
        : { ok: false, folder, issue: parsed.failure },
    );
  }
  return listed.toSorted((a, b) => a.folder.localeCompare(b.folder));
}

const sameFiles = (left: StoreFiles | null, right: StoreFiles) =>
  left !== null &&
  left.tickets === right.tickets &&
  left.decisions === right.decisions &&
  left.forYou === right.forYou &&
  left.cloudRuns === right.cloudRuns &&
  sameOversize(left.oversize, right.oversize);

/**
 * `poll(key)` reads the board's files every few seconds while mounted and the app is active.
 * `files(key)` keeps the last read, so a blurred tab and the For you badge show it without polling.
 */
export function createBoardStore(
  filesAtom: Atom.Atom<ProjectFiles | null>,
  activeAtom: Atom.Atom<boolean>,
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
      const read = (name: string) => project.read(cwd, `${dir}/${name}`);
      let current = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      // The next round waits for this one, so a slow link never stacks reads.
      const refresh = () =>
        Promise.allSettled([
          read("tickets.json"),
          read("decisions.tsv"),
          read("foryou.jsonl"),
          read(CLOUD_RUNS_FILE),
        ])
          .then(([tickets, decisions, forYou, cloudRuns]) => {
            const last = get.registry.get(files(key));
            const settle = (
              name: string,
              result: PromiseSettledResult<string | null>,
              before: string | null | undefined,
            ) => settleStoreFile(name, result, before, last?.oversize);
            const reads = {
              tickets: settle("tickets.json", tickets, last?.tickets),
              decisions: settle("decisions.tsv", decisions, last?.decisions),
              forYou: settle("foryou.jsonl", forYou, last?.forYou),
              cloudRuns: settle(CLOUD_RUNS_FILE, cloudRuns, last?.cloudRuns),
            };
            const settled = Object.values(reads);
            if (!current || settled.every((file) => file.unreadable)) return;
            const next = {
              tickets: reads.tickets.text,
              decisions: reads.decisions.text,
              forYou: reads.forYou.text,
              cloudRuns: reads.cloudRuns.text,
              oversize: settled.flatMap((file) => (file.oversize === null ? [] : [file.oversize])),
            };
            if (!sameFiles(last, next)) get.registry.set(files(key), next);
          })
          .then(() => {
            if (current) timer = setTimeout(refresh, STORE_POLL_MS);
          });
      void refresh();
      get.addFinalizer(() => {
        current = false;
        clearTimeout(timer);
      });
    }).pipe(Atom.withLabel(`phone-board-poll:${key}`)),
  );
  return { files, poll };
}
