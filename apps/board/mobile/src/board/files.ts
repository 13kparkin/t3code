import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { BOARDS_DIR, isArchivedBoard, type ListedBoard } from "@agent-board/app/domain/board";
import { parseProjectStore, PROJECT_FILE } from "@agent-board/app/domain/projectCalls";
import type { ReviewTemplate } from "@agent-board/app/domain/reviewTemplate";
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

const engineFilesAtom = Atom.make((get): ProjectFiles | null => {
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

const boardStore = createBoardStore(engineFilesAtom, appActiveAtom);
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

const NO_TEMPLATES: ReadonlyArray<ReviewTemplate> = [];

/** Desktop custom review templates projected read-only into `.agentboard/_project/project.json`. */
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
              ? (parsed.success.reviewTemplates ?? NO_TEMPLATES)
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

export const boardListAtom = Atom.make((get): BoardList | Error | null => {
  const projects = get(boardProjectsAtom);
  const files = get(engineFilesAtom);
  if (projects === null || projects instanceof Error) return projects;
  if (files !== null) {
    let current = true;
    get.addFinalizer(() => {
      current = false;
    });
    void (async () => {
      const boards: Array<BoardChoice> = [];
      const problems: Array<string> = [];
      for (const { project, error } of projects) {
        if (project.archivedAt != null) continue;
        if (error !== null) {
          problems.push(`${project.title}: ${error}`);
          continue;
        }
        try {
          for (const listed of await listBoards(files, project.workspaceRoot)) {
            if (isArchivedBoard(project, listed)) continue;
            boards.push({ key: boardKey(project.workspaceRoot, listed.folder), project, listed });
          }
        } catch (cause) {
          problems.push(`${project.title}: ${cause instanceof Error ? cause.message : cause}`);
        }
      }
      if (current) get.setSelf({ boards, problems });
    })();
  }
  return Option.getOrNull(get.self<BoardList | Error | null>());
}).pipe(Atom.withLabel("phone-board-list"));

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
