import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  BOARDS_DIR,
  isArchivedBoard,
  type ListedBoard,
  parseBoardForLoad,
} from "@agent-board/app/domain/board";
import { type PendingChange, withPending } from "@agent-board/app/domain/pendingBoards";
import { parseProjectStore, PROJECT_FILE } from "@agent-board/app/domain/projectCalls";
import {
  type ReviewTemplate,
  sanitizeMirroredReviewTemplates,
} from "@agent-board/app/domain/reviewTemplate";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import { AppState } from "react-native";

import { boardProjectsAtom, engineFiles, engineStatusAtom } from "../connection/engine";
import { boardKey, createBoardStore, listBoards, type ProjectFiles } from "./boardAtoms";

export const connectedEnvironmentAtom = Atom.make((get) => {
  const status = get(engineStatusAtom);
  return status.kind === "connected" ? status.environmentId : null;
}).pipe(Atom.withLabel("phone-connected-environment"));

export const engineFilesAtom = Atom.make((get): ProjectFiles | null => {
  const environmentId = get(connectedEnvironmentAtom);
  return environmentId === null ? null : engineFiles(get.registry, environmentId);
}).pipe(Atom.withLabel("phone-engine-files"));

export const appActiveAtom = Atom.make((get) => {
  const subscription = AppState.addEventListener("change", (state) =>
    get.setSelf(state === "active"),
  );
  get.addFinalizer(() => subscription.remove());
  return AppState.currentState === "active";
}).pipe(Atom.withLabel("phone-app-active"));

const boardStore = createBoardStore(engineFilesAtom, appActiveAtom, (registry) => {
  registry.refresh(boardListAtom);
});
export const boardFilesAtom = boardStore.files;
export const boardPollAtom = boardStore.poll;

type BoardEntries = ReadonlyArray<{ readonly path: string; readonly kind: string }>;

/** The entries at the top of a board's folder, read once, for the wide canvas's Artifacts section. */
export const boardEntriesAtom = Atom.family((key: string) =>
  Atom.make((get): BoardEntries | null => {
    const files = get(engineFilesAtom);
    if (files !== null) {
      const split = key.lastIndexOf(`/${BOARDS_DIR}/`);
      void files.list(key.slice(0, split), key.slice(split + 1)).then(
        (entries) => get.setSelf(entries ?? []),
        () => get.setSelf([]),
      );
    }
    return Option.getOrNull(get.self<BoardEntries | null>());
  }).pipe(Atom.withLabel(`phone-board-entries:${key}`)),
);

const NO_PENDING: ReadonlyArray<PendingChange> = [];
const NO_TEMPLATES: ReadonlyArray<ReviewTemplate> = [];

export const projectReviewTemplatesAtom = Atom.family((cwd: string) =>
  Atom.make((get): ReadonlyArray<ReviewTemplate> => {
    if (cwd === "") return NO_TEMPLATES;
    const files = get(engineFilesAtom);
    if (files !== null) {
      let current = true;
      get.addFinalizer(() => {
        current = false;
      });
      void files.read(cwd, PROJECT_FILE).then(
        (text) => {
          if (!current) return;
          const parsed = parseProjectStore(text);
          get.setSelf(
            Result.isSuccess(parsed)
              ? sanitizeMirroredReviewTemplates(parsed.success.reviewTemplates ?? NO_TEMPLATES)
              : NO_TEMPLATES,
          );
        },
        () => {
          if (current) get.setSelf(NO_TEMPLATES);
        },
      );
    }
    return Option.getOrElse(get.self<ReadonlyArray<ReviewTemplate>>(), () => NO_TEMPLATES);
  }).pipe(Atom.withLabel(`phone-project-review-templates:${cwd}`)),
);

const NOT_POLLING = Atom.make<void>(undefined).pipe(Atom.withLabel("phone-board-poll:none"));

/** Bottom tabs keep a visited screen mounted, so only the focused one polls. */
export function useBoardFiles(key: string) {
  useAtomValue(useIsFocused() ? boardStore.poll(key) : NOT_POLLING);
  return useAtomValue(boardFilesAtom(key));
}

export interface BoardChoice {
  readonly key: string;
  readonly project: EnvironmentProject;
  readonly listed: ListedBoard;
}

export interface BoardList {
  readonly boards: ReadonlyArray<BoardChoice>;
  readonly problems: ReadonlyArray<string>;
}

const loadedListAtom = Atom.writable<BoardList | Error | null, BoardChoice>(
  (get) => {
    const projects = get(boardProjectsAtom);
    const files = get(engineFilesAtom);
    if (projects === null || projects instanceof Error) return projects;
    if (files !== null) {
      let current = true;
      get.addFinalizer(() => {
        current = false;
      });
      const live = projects.filter(({ project }) => project.archivedAt == null);
      const readable = live.filter(({ error }) => error === null);
      void listBoards(
        files,
        readable.map(({ project }) => project.workspaceRoot),
      ).then((lists) => {
        if (!current) return;
        const boards: Array<BoardChoice> = [];
        const problems: Array<string> = [];
        for (const entry of live) {
          const { project } = entry;
          const listed = lists[readable.indexOf(entry)] ?? [];
          const problem = entry.error ?? (listed instanceof Error ? listed.message : null);
          if (problem !== null || listed instanceof Error) {
            problems.push(`${project.title}: ${problem}`);
            continue;
          }
          for (const board of listed) {
            if (isArchivedBoard(project, board)) continue;
            boards.push({
              key: boardKey(project.workspaceRoot, board.folder),
              project,
              listed: board,
            });
          }
        }
        get.setSelf({ boards, problems });
      });
    }
    return Option.getOrNull(get.self<BoardList | Error | null>());
  },
  (ctx, saved) => {
    const list = ctx.get(loadedListAtom);
    if (list === null || list instanceof Error) return;
    ctx.setSelf({
      ...list,
      boards: list.boards.map((choice) => (choice.key === saved.key ? saved : choice)),
    });
  },
).pipe(Atom.withLabel("phone-loaded-board-list"));

/** Changes on screen before their file is saved, by board key. */
const pendingChangesAtom = Atom.make<ReadonlyMap<string, ReadonlyArray<PendingChange>>>(
  new Map(),
).pipe(Atom.keepAlive, Atom.withLabel("phone-pending-board-changes"));

/** The boards of every open project, with the changes still being saved. A refresh reads them again. */
export const boardListAtom = Atom.readable(
  (get): BoardList | Error | null => {
    const list = get(loadedListAtom);
    const pending = get(pendingChangesAtom);
    if (list === null || list instanceof Error || pending.size === 0) return list;
    return {
      ...list,
      boards: list.boards.map((choice) => {
        const [listed = choice.listed] = withPending(
          [choice.listed],
          pending.get(choice.key) ?? NO_PENDING,
        );
        return listed === choice.listed ? choice : { ...choice, listed };
      }),
    };
  },
  (refresh) => refresh(loadedListAtom),
).pipe(Atom.withLabel("phone-board-list"));

/** Shows `apply` on one board while `save` runs, then the text it saved. A failure takes the change back and rejects. */
export async function showWhileSaving(
  registry: AtomRegistry.AtomRegistry,
  choice: BoardChoice,
  apply: PendingChange["apply"],
  save: () => Promise<string>,
) {
  const { folder } = choice.listed;
  const change: PendingChange = { folder, apply };
  const setChanges = (
    update: (changes: ReadonlyArray<PendingChange>) => ReadonlyArray<PendingChange>,
  ) =>
    registry.update(pendingChangesAtom, (pending) => {
      const next = new Map(pending);
      const changes = update(next.get(choice.key) ?? NO_PENDING);
      if (changes.length === 0) next.delete(choice.key);
      else next.set(choice.key, changes);
      return next;
    });
  setChanges((changes) => [...changes, change]);
  try {
    const text = await save();
    registry.set(loadedListAtom, { ...choice, listed: { ...parseBoardForLoad(text), folder } });
  } finally {
    setChanges((changes) => changes.filter((entry) => entry !== change));
    registry.refresh(boardListAtom);
  }
}

export const pickedBoardAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("phone-picked-board"),
);

/** Picking from the project list shows the board on For you, Running and Chat, and opens Running. */
export function chooseBoard(
  registry: AtomRegistry.AtomRegistry,
  navigation: { navigate: (tab: "Running") => void },
  key: string,
) {
  registry.set(pickedBoardAtom, key);
  navigation.navigate("Running");
}

export const shownBoardAtom = Atom.make((get): BoardChoice | null => {
  const list = get(boardListAtom);
  if (list === null || list instanceof Error) return null;
  const picked = get(pickedBoardAtom);
  return list.boards.find((choice) => choice.key === picked) ?? list.boards[0] ?? null;
}).pipe(Atom.withLabel("phone-shown-board"));
