import { useAtomValue } from "@effect/atom-react";
import { useMemo } from "react";

import type { CallEvent, CardState } from "../domain/board";
import { EMPTY_PROJECT, PROJECT_DIR } from "../domain/projectCalls";
import { projectBoardsAtom } from "../state/boards";
import type { ValidBoard } from "../store/boardFiles";

/** A project's `project.json`, the ids of its calls, its unarchived boards, and why `project.json` did not parse. */
export function useProjectCalls(projectId: string) {
  const listing = useAtomValue(projectBoardsAtom(projectId));
  return useMemo(() => {
    const store = listing.status === "ready" ? listing.project : EMPTY_PROJECT;
    return {
      store,
      projectCalls: new Set(store.calls.map((call) => call.id)),
      boards:
        listing.status === "ready"
          ? listing.boards.filter(
              (listed): listed is ValidBoard => listed.ok && !listed.board.archived,
            )
          : [],
      issue: listing.status === "ready" ? listing.projectIssue : null,
    };
  }, [listing]);
}

const NO_CALLS: ReadonlyArray<CallEvent> = [];
const NO_STATES: Readonly<Record<string, CardState>> = {};

/** A board's own calls and its project's, their states, and the folder that holds each call's record. */
export function useBoardCalls(projectId: string, listed: ValidBoard) {
  const project = useProjectCalls(projectId);
  const { calls = NO_CALLS, cardStates = NO_STATES } = listed.board;
  return useMemo(
    () => ({
      ...project,
      calls: [...calls, ...project.store.calls],
      // A project call's Done and Archive states are in project.json, so every board shows the same.
      callStates: { ...cardStates, ...project.store.cardStates },
      folderOf: (key: string) => (project.projectCalls.has(key) ? PROJECT_DIR : listed.folder),
    }),
    [project, calls, cardStates, listed.folder],
  );
}
