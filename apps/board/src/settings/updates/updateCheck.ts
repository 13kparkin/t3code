import { Atom, type AtomRegistry } from "effect/reactivity";

import { engineEnvironmentIdAtom } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { settingsPageAtom } from "../../state/settingsPage";

/** Looks for a new app and engine release now. Each answer shows in its row on the Updates page. */
export function checkForUpdates(registry: AtomRegistry.AtomRegistry) {
  window.board?.appUpdate.check();
  const environmentId = registry.get(engineEnvironmentIdAtom);
  if (environmentId !== null) {
    registry.refresh(serverEnvironment.npmRelease({ environmentId, input: { spec: "latest" } }));
  }
}

/** The app mounts this, so each opening of Settings > Updates runs one check. */
export const checkOnOpenAtom = Atom.make((get) => {
  if (get(settingsPageAtom) !== "updates") return;
  const registry = get.registry;
  // A refresh writes the registry, so it waits for this read to end, as in updateWatcherAtom.
  queueMicrotask(() => checkForUpdates(registry));
}).pipe(Atom.withLabel("check-updates-on-open"));
