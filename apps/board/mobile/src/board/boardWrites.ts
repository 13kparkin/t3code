const boardQueues = new Map<string, Promise<unknown>>();

/** The queue every write to one board's `board.json` goes through. */
export const boardQueueKey = (board: {
  readonly project: { readonly environmentId: string; readonly id: string };
  readonly folder: string;
}) => `${board.project.environmentId}:${board.project.id}/${board.folder}`;

/**
 * Serializes writes per board in FIFO order without dropping queued jobs when two picks happen
 * back to back. Different boards proceed independently.
 */
export function serializePerBoard<T>(boardKey: string, task: () => Promise<T>): Promise<T> {
  const previous = boardQueues.get(boardKey) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  boardQueues.set(boardKey, next);
  return next.finally(() => {
    if (boardQueues.get(boardKey) === next) boardQueues.delete(boardKey);
  });
}
