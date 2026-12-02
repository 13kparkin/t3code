import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";

import type { Ticket } from "../domain/ticket";
import { trimSlashes } from "../files/target";

export interface TicketWorktree {
  readonly path: string;
  readonly found: boolean;
}

export function ticketWorktree(
  ticket: Pick<Ticket, "worktreePath" | "branch" | "threads">,
  _threads: ReadonlyArray<{
    readonly id: string;
    readonly worktreePath: OrchestrationV2ThreadShell["worktreePath"];
  }>,
  _onDisk: ReadonlyMap<string, string | null> | null,
): TicketWorktree | null | undefined {
  return ticket.worktreePath == null
    ? null
    : { path: trimSlashes(ticket.worktreePath), found: false };
}
