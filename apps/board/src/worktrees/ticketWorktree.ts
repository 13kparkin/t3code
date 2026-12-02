import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";

import type { Ticket } from "../domain/ticket";
import { recordedWorktree, type TicketWorktree, trimSlashes } from "../files/target";
import { ROLE_SPECS } from "../orchestrator/roleSpecs";

// A shared role runs in its parent's folder, which can be the orchestrator's.
const BUILDER_ROLES: ReadonlySet<string> = new Set(
  ROLE_SPECS.filter((role) => role.isolation === "worktree").map((role) => role.name),
);

/**
 * The ticket's worktree: the recorded one, else the one with its branch checked out, else its
 * latest builder's. A found one must be in `onDisk`, git's worktrees without the main checkout.
 * Undefined until that list is read.
 */
export function ticketWorktree(
  ticket: Pick<Ticket, "worktreePath" | "branch" | "threads">,
  threads: ReadonlyArray<{
    readonly id: string;
    readonly worktreePath: OrchestrationV2ThreadShell["worktreePath"];
  }>,
  onDisk: ReadonlyMap<string, string | null> | null,
): TicketWorktree | null | undefined {
  const recorded = recordedWorktree(ticket);
  if (recorded !== null) return recorded;
  if (onDisk === null) return undefined;
  const onBranch = [...onDisk].find(([, branch]) => branch === ticket.branch)?.[0];
  const built = (ticket.threads ?? [])
    .filter((entry) => BUILDER_ROLES.has(entry.role))
    .toReversed()
    .map((entry) => threads.find((thread) => thread.id === entry.threadId)?.worktreePath)
    .map((path) => trimSlashes(path ?? ""))
    .find((path) => onDisk.has(path));
  const path = onBranch ?? built;
  return path === undefined ? null : { path, found: true };
}
