import { Atom, type AtomRegistry } from "effect/reactivity";

export const agentPanelAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("agent-panel"),
);

/** Opens an agent by its board id, which is a thread id or a cloud run's `cloud:<id>`. */
export const openAgentPanel = (registry: AtomRegistry.AtomRegistry, agentId: string) =>
  registry.set(agentPanelAtom, agentId);

export const closeAgentPanel = (registry: AtomRegistry.AtomRegistry) =>
  registry.set(agentPanelAtom, null);
