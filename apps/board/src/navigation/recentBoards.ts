import { Atom, type AtomRegistry } from "effect/reactivity";

export interface BoardRef {
  readonly projectId: string;
  readonly folder: string;
}

const MAX_RECENT_BOARDS = 12;

const sameBoard = (a: BoardRef, b: BoardRef): boolean =>
  a.projectId === b.projectId && a.folder === b.folder;

export function recordRecentBoard(
  list: ReadonlyArray<BoardRef>,
  entry: BoardRef,
  max = MAX_RECENT_BOARDS,
): ReadonlyArray<BoardRef> {
  return [entry, ...list.filter((item) => !sameBoard(item, entry))].slice(0, max);
}

export function cycleRecentBoard(
  list: ReadonlyArray<BoardRef>,
  active: BoardRef | null,
  direction: 1 | -1,
): BoardRef | null {
  if (list.length < 2) return null;
  const currentIndex = active === null ? -1 : list.findIndex((item) => sameBoard(item, active));
  if (currentIndex === -1) return direction === 1 ? (list[0] ?? null) : (list.at(-1) ?? null);
  const nextIndex = (currentIndex + direction + list.length) % list.length;
  return list[nextIndex] ?? null;
}

export function cycleDirectionForShortcut(event: {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
}): 1 | -1 | null {
  if (!event.ctrlKey || event.altKey || event.metaKey || event.key !== "Tab") return null;
  return event.shiftKey ? -1 : 1;
}

export const recentBoardsAtom = Atom.make<ReadonlyArray<BoardRef>>([]).pipe(
  Atom.keepAlive,
  Atom.withLabel("recent-boards"),
);

export const pushRecentBoard = (registry: AtomRegistry.AtomRegistry, entry: BoardRef): void => {
  registry.set(recentBoardsAtom, recordRecentBoard(registry.get(recentBoardsAtom), entry));
};
