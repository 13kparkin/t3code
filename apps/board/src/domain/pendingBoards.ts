import type { Board, ListedBoard } from "./board";

/** A `board.json` change that shows before its file is saved. A null folder is every board of the project. */
export interface PendingChange {
  readonly folder: string | null;
  readonly apply: (board: Board) => Board;
}

/** The boards as they read once every pending change is saved, in the order the changes were made. */
export function withPending(
  boards: ReadonlyArray<ListedBoard>,
  pending: ReadonlyArray<PendingChange>,
): ReadonlyArray<ListedBoard> {
  if (pending.length === 0) return boards;
  return boards.map((listed) => {
    if (!listed.ok) return listed;
    const changes = pending.filter(({ folder }) => folder === null || folder === listed.folder);
    if (changes.length === 0) return listed;
    return { ...listed, board: changes.reduce((board, { apply }) => apply(board), listed.board) };
  });
}
