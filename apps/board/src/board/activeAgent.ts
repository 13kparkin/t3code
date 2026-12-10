import { ROLE_SPECS } from "../orchestrator/roleSpecs";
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

/** Roles that own a branch in their own worktree. The orchestrator starts reviewers for a builder, so the role, not parentage, says which agent is the builder. */
const BUILDER_ROLES: ReadonlySet<string> = new Set(
  ROLE_SPECS.filter((role) => role.isolation === "worktree" && !role.readOnly).map(
    (role) => role.name,
  ),
);

export interface AgentGroups {
  /** The ticket's main builder, cloud or local. A live builder wins, else the newest. Null when none ran. */
  readonly builder: AgentView | null;
  /** The other agents that run now, listed under the builder. */
  readonly running: ReadonlyArray<AgentView>;
  /** The other agents that do not, which the list folds by default. */
  readonly rest: ReadonlyArray<AgentView>;
}

/** A ticket's Agents list on both clients: the main builder, then its live sub-agents, then the folded rest. */
export function groupAgents(agents: ReadonlyArray<AgentView>): AgentGroups {
  const ordered = runningFirst(agents);
  const builder = ordered.find((agent) => BUILDER_ROLES.has(agent.role)) ?? null;
  const others = ordered.filter((agent) => agent !== builder);
  return {
    builder,
    running: others.filter((agent) => LIVE.has(agent.runState)),
    rest: others.filter((agent) => !LIVE.has(agent.runState)),
  };
}
