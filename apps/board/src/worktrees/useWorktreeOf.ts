import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { OrchestrationV2ShellSnapshot } from "@t3tools/contracts/orchestrationV2";
import { useCallback } from "react";

import type { Ticket } from "../domain/ticket";
import { threadFamilies } from "../state/family";
import { ticketWorktree } from "./ticketWorktree";
import { worktreesOnDiskAtom } from "./vcsAtoms";

// Most shell updates move only the cursor, and keep the same rows.
const threadsOf = (snapshot: OrchestrationV2ShellSnapshot | null) => snapshot?.threads;

/** `ticketWorktree` over the engine's threads and git's worktrees. */
export function useWorktreeOf({ environmentId, workspaceRoot }: EnvironmentProject) {
  const threads = useAtomValue(threadFamilies.snapshotAtom(environmentId), threadsOf);
  // shortcut: git is listed again only when a thread changes worktree or branch, so one made
  // outside every thread shows when the board is next opened.
  const onDisk = useAtomValue(worktreesOnDiskAtom(JSON.stringify([environmentId, workspaceRoot])));
  return useCallback(
    (ticket: Pick<Ticket, "worktreePath" | "branch" | "threads">) =>
      ticketWorktree(ticket, threads ?? [], onDisk),
    [threads, onDisk],
  );
}
