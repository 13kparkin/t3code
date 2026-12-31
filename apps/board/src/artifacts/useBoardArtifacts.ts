import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { useCallback, useContext, useMemo } from "react";

import { boardFiles, EMPTY_INDEX } from "../domain/artifact";
import { BOARDS_DIR } from "../domain/board";
import { boardRoots, type FilesBoard, locate, trimSlashes } from "../files/target";
import { boardArtifactsAtom, boardArtifactsKey } from "../state/artifacts";
import type { BoardModel } from "../state/boardModel";
import { openFile } from "../state/filesView";
import type { Artifact } from "../store/artifacts";
import type { ValidBoard } from "../store/boardFiles";
import { useWorktreeOf } from "../worktrees/useWorktreeOf";
import type { ArtifactsValue } from "./ArtifactsContext";

/** A board's artifacts. Opening one opens its file as a tab in the main view. */
export function useBoardArtifacts(
  project: EnvironmentProject,
  listed: ValidBoard,
  model: BoardModel,
): ArtifactsValue {
  const registry = useContext(RegistryContext);
  const { board } = listed;
  const worktreeOf = useWorktreeOf(project);
  const tickets = useMemo(
    () => Object.values(model.lanes).flatMap((lane) => lane.map((view) => view.ticket)),
    [model],
  );
  const listing = useAtomValue(boardArtifactsAtom(boardArtifactsKey(project.id, listed.folder)));
  const index = listing?.index ?? EMPTY_INDEX;
  const loaded = listing?.complete === true;
  const ticketKeys = tickets.map((ticket) => ticket.key).join("\n");
  const unclaimed = useMemo(
    () => boardFiles(index, new Set(ticketKeys.split("\n"))),
    [index, ticketKeys],
  );
  const files = useMemo<FilesBoard>(
    () => ({
      environmentId: project.environmentId,
      // The engine serves an absolute path whichever thread names it, and a board has a thread of its own to name.
      mediaThreadId: board.orchestratorThreadId ?? board.id,
      roots: boardRoots(project, tickets, worktreeOf),
    }),
    [project, board.id, board.orchestratorThreadId, tickets, worktreeOf],
  );
  const open = useCallback(
    (artifact: Pick<Artifact, "absolutePath">) => {
      const located = locate(files.roots, artifact.absolutePath);
      if (located !== null) openFile(registry, { cwd: located.root.cwd, path: located.path });
    },
    [registry, files.roots],
  );
  const boardDir = `${trimSlashes(project.workspaceRoot)}/${BOARDS_DIR}/${listed.folder}`;
  return useMemo(
    () => ({ files, boardId: board.id, boardDir, index, boardFiles: unclaimed, loaded, open }),
    [files, board.id, boardDir, index, unclaimed, loaded, open],
  );
}
