import { Atom, type AtomRegistry } from "effect/reactivity";

import { engineEnvironmentIdAtom } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { settingsPageAtom } from "../../state/settingsPage";

/** Looks for a new app and engine release now. Each answer lands in its row on the Updates page. */
export function checkForUpdates(registry: AtomRegistry.AtomRegistry) {
  window.board?.appUpdate.check();
  const environmentId = registry.get(engineEnvironmentIdAtom);
  if (environmentId !== null) {
    registry.refresh(serverEnvironment.npmRelease({ environmentId, input: { spec: "latest" } }));
  }
}

/** Mounted by the app: each time Settings > Updates opens, it checks once. */
export const checkOnOpenAtom = Atom.make((get) => {
  if (get(settingsPageAtom) !== "updates") return;
  const registry = get.registry;
  queueMicrotask(() => checkForUpdates(registry));
}).pipe(Atom.withLabel("check-updates-on-open"));
