import type { AtomRegistry } from "effect/reactivity";

import { showPanelTab, panelAtom, setPanelOpen } from "../browser/panel";
import { localStateField } from "../store/localState";

const threadShown = localStateField("threadShown");
export const threadShownAtom = threadShown.atom;

export const threadKey = (projectId: string, folder: string) => `${projectId}/${folder}`;

export function chatThreadVisible(registry: AtomRegistry.AtomRegistry): boolean {
  const { open, tab } = registry.get(panelAtom);
  return open && tab === "chat";
}

export function applyThreadShown(registry: AtomRegistry.AtomRegistry, shown: boolean) {
  if (shown) showPanelTab(registry, "chat");
  else if (chatThreadVisible(registry)) setPanelOpen(registry, false);
}

export function setThreadShown(registry: AtomRegistry.AtomRegistry, key: string, shown: boolean) {
  const next = { ...registry.get(threadShownAtom), [key]: shown };
  const saved = threadShown.change(registry, () => next);
  applyThreadShown(registry, shown);
  return saved;
}
