import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { useCallback } from "react";

import type { Ticket } from "../domain/ticket";
import { threadFamilies } from "../state/family";
import { ticketWorktree } from "./ticketWorktree";
import { worktreesOnDiskAtom } from "./vcsAtoms";

/** `ticketWorktree` over the engine's threads and git's worktrees. */
export function useTicketWorktree({ environmentId, workspaceRoot }: EnvironmentProject) {
  const threads = useAtomValue(threadFamilies.snapshotAtom(environmentId))?.threads;
  // shortcut: git is listed when the first view asks, so a worktree made while one stays open
  // shows once they have all closed. List again on a new thread worktree if that bites.
  const onDisk = useAtomValue(worktreesOnDiskAtom(JSON.stringify([environmentId, workspaceRoot])));
  return useCallback(
    (ticket: Pick<Ticket, "worktreePath" | "branch" | "threads">) =>
      ticketWorktree(ticket, threads ?? [], onDisk),
    [threads, onDisk],
  );
}
