import { Atom } from "effect/reactivity";

import { settingsPageAtom } from "../settings/settingsPage";

const windowVisibleAtom = Atom.make((get) => {
  // Plain tests load this module without a DOM.
  const page = globalThis.document;
  if (page === undefined) return true;
  const follow = () => get.setSelf(page.visibilityState !== "hidden");
  page.addEventListener("visibilitychange", follow);
  get.addFinalizer(() => page.removeEventListener("visibilitychange", follow));
  return page.visibilityState !== "hidden";
}).pipe(Atom.withLabel("window-visible"));

/** Whether the user can see the open board: the window shows, and Settings does not cover it. */
export const boardVisibleAtom = Atom.make(
  (get) => get(windowVisibleAtom) && get(settingsPageAtom) === null,
).pipe(Atom.withLabel("board-visible"));
