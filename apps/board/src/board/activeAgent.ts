import type { AgentView } from "../state/boardModel";

const LIVE = new Set<AgentView["runState"]>(["working", "waiting"]);

/** Live agents first, then the rest, each newest first. Both clients list a ticket's agents in this order. */
export const runningFirst = (agents: ReadonlyArray<AgentView>): ReadonlyArray<AgentView> =>
  agents.toSorted(
    (a, b) =>
      Number(LIVE.has(b.runState)) - Number(LIVE.has(a.runState)) ||
      b.updatedAt.localeCompare(a.updatedAt),
  );

export const activeAgentOf = (agents: ReadonlyArray<AgentView>): AgentView | undefined => {
  const [first] = runningFirst(agents);
  return first !== undefined && LIVE.has(first.runState) ? first : undefined;
};
