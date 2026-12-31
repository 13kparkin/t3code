import { useMemo, useState } from "react";

import { type BoardModel, shareBoard } from "./boardModel";

/** The board model with every part that did not change since the last render kept as it was. */
export function useSharedBoard<T extends BoardModel | null>(next: T): T | BoardModel {
  const [last, setLast] = useState<T | BoardModel>(next);
  const shared = useMemo(
    () => (last === null || next === null ? next : shareBoard(last, next)),
    [last, next],
  );
  // This settles in one more pass, because sharing with itself changes nothing.
  if (shared !== last) setLast(shared);
  return shared;
}
