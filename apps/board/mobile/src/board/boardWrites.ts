const boardQueues = new Map<string, Promise<unknown>>();

/** The queue every write to one board's `board.json` goes through. */
export const boardQueueKey = (board: {
  readonly project: { readonly environmentId: string; readonly id: string };
  readonly folder: string;
}) => `${board.project.environmentId}:${board.project.id}/${board.folder}`;

/** Runs one board's writes in call order. Different boards do not wait for each other. */
export function serializePerBoard<T>(boardKey: string, task: () => Promise<T>): Promise<T> {
  const previous = boardQueues.get(boardKey) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  boardQueues.set(boardKey, next);
  return next.finally(() => {
    if (boardQueues.get(boardKey) === next) boardQueues.delete(boardKey);
  });
}
