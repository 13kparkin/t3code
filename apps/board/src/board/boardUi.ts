import { Atom, type AtomRegistry } from "effect/reactivity";

import { showBoard } from "../state/filesView";
import { type FileBox, localStateField } from "../store/localState";
import { noteBoxKey, userNoteId } from "./layout";

const frameOrder = localStateField("frameOrder");
/** The order the user dragged each lane's frames to, by board id then lane. The saved order replaces the empty one on launch. */
export const frameOrderAtom = frameOrder.atom;

export function saveFrameOrder(
  registry: AtomRegistry.AtomRegistry,
  boardId: string,
  lane: string,
  keys: ReadonlyArray<string>,
) {
  return frameOrder.change(registry, (all) => ({
    ...all,
    [boardId]: { ...all[boardId], [lane]: keys },
  }));
}

/** A canvas filter flipped from its default on one board, or a ticket section collapsed on every ticket. */
export type FoldKey = `lane:${string}:${string}` | `sec:${string}`;
export const laneKey = (boardId: string, lane: string): FoldKey => `lane:${boardId}:${lane}`;
export const sectionKey = (id: string): FoldKey => `sec:${id}`;

const folded = localStateField("folded");
/** Canvas filters flipped from their default, and ticket sections folded away. Defaults hold until the saved set arrives. */
export const foldedAtom = Atom.make((get): ReadonlySet<string> => new Set(get(folded.atom))).pipe(
  Atom.withLabel("folded-set"),
);

export const setFolded = (registry: AtomRegistry.AtomRegistry, key: FoldKey, fold: boolean) =>
  folded.change(registry, (keys) => {
    const next = new Set(keys);
    if (fold) next.add(key);
    else next.delete(key);
    return [...next];
  });

export const toggleFolded = (registry: AtomRegistry.AtomRegistry, key: FoldKey) =>
  setFolded(registry, key, !registry.get(foldedAtom).has(key));

/** One board's flipped filter ids, joined, so a section fold does not reach the canvas. */
export const filterFlipsAtom = Atom.family((boardId: string) =>
  Atom.make((get) => {
    const prefix = `lane:${boardId}:`;
    return [...get(foldedAtom)]
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length))
      .sort()
      .join(",");
  }).pipe(Atom.withLabel(`filter-flips:${boardId}`)),
);

const fileBoxes = localStateField("fileBoxes");
/** The Artifacts area and the files sections of every board: where each sits, its size, and whether it is open. */
export const fileBoxesAtom = fileBoxes.atom;

/** Changes one box of one board, from what is saved or `fallback`, in the atom and in `local-state.json`. */
export function changeFileBox(
  registry: AtomRegistry.AtomRegistry,
  boardId: string,
  key: string,
  fallback: FileBox,
  change: (box: FileBox) => FileBox,
) {
  return fileBoxes.change(registry, (all) => ({
    ...all,
    [boardId]: { ...all[boardId], [key]: change(all[boardId]?.[key] ?? fallback) },
  }));
}

/** The file note to pan into view once, by its id, after Show on board. */
export const revealNoteAtom = Atom.make<string | null>(null).pipe(Atom.withLabel("reveal-note"));

/** Whether a board file is pinned to the canvas, from the board's saved boxes. */
export const isNoteShown = (boxes: Readonly<Record<string, FileBox>> | undefined, path: string) =>
  boxes?.[noteBoxKey(userNoteId(path))]?.open === true;

/** Pins a board file to the canvas, or takes the pin off. A pin comes back at its old place. */
export function setNoteShown(
  registry: AtomRegistry.AtomRegistry,
  boardId: string,
  path: string,
  shown: boolean,
) {
  const id = userNoteId(path);
  if (shown) {
    showBoard(registry);
    registry.set(revealNoteAtom, id);
  }
  return changeFileBox(registry, boardId, noteBoxKey(id), { x: 0, y: 0 }, (box) => ({
    ...box,
    open: shown,
  }));
}
