import type { AtomRegistry } from "effect/reactivity";

import type { PickerValue } from "../domain/picker";
import { localStateField } from "../store/localState";

const defaultOrchestrator = localStateField("defaultOrchestrator");
/** The default orchestrator model from Settings, or null for the built-in one. The saved value replaces null on launch. */
export const defaultOrchestratorAtom = defaultOrchestrator.atom;

export const saveDefaultOrchestrator = (
  registry: AtomRegistry.AtomRegistry,
  next: PickerValue | null,
) => defaultOrchestrator.change(registry, () => next);
