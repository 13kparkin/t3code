import { ThreadId } from "@t3tools/contracts/baseSchemas";

import type { ProjectBoards } from "../state/boards";
import type { ValidBoard } from "../store/boardFiles";

export const automationBoards = (state: ProjectBoards): ReadonlyArray<ValidBoard> =>
  state.status === "ready"
    ? state.boards.filter((listed): listed is ValidBoard => listed.ok && !listed.board.archived)
    : [];

export const pickedBoard = (boards: ReadonlyArray<ValidBoard>, folder: string | null) =>
  boards.find((listed) => listed.folder === folder) ?? boards[0];

export function boardThread(
  listed: ValidBoard | undefined,
): { readonly threadId: ThreadId } | { readonly problem: string } {
  if (listed === undefined) return { problem: "Pick a board." };
  const { name, orchestratorThreadId } = listed.board;
  if (orchestratorThreadId === null) return { problem: `Start ${name}'s orchestrator first.` };
  return { threadId: ThreadId.make(orchestratorThreadId) };
}
