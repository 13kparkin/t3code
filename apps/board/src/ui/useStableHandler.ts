import { useCallback, useLayoutEffect, useRef } from "react";

/** A handler that keeps its identity and runs the latest render's closure, so a memoized child that takes it stays put. */
export function useStableHandler<Args extends ReadonlyArray<unknown>>(
  handler: (...args: Args) => void,
): (...args: Args) => void {
  const latest = useRef(handler);
  useLayoutEffect(() => {
    latest.current = handler;
  });
  return useCallback((...args: Args) => latest.current(...args), []);
}
