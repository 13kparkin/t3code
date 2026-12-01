import type { ValidBoard } from "../store/boardFiles";

/** Whose chat this is: a board's orchestrator, or a free agent the user started on the canvas. */
export type ChatSubject =
  | { readonly kind: "orchestrator"; readonly listed: ValidBoard }
  | { readonly kind: "agent" };
