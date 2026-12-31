/** Runs `run` over `items`, `size` at a time, and resolves to the results in the items' order. An abort stops it before the next batch. */
export async function inBatches<T, R>(
  items: ReadonlyArray<T>,
  size: number,
  run: (item: T) => Promise<R>,
  signal?: AbortSignal,
): Promise<R[]> {
  const results: R[] = [];
  for (let start = 0; start < items.length; start += size) {
    signal?.throwIfAborted();
    results.push(...(await Promise.all(items.slice(start, start + size).map(run))));
  }
  return results;
}
