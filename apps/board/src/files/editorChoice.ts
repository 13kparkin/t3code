import { EDITORS, type EditorId } from "@t3tools/contracts/editor";

/** An editor the menu offers, and whether the engine or the desktop app on this PC launches it. */
export interface MenuEditor {
  readonly id: EditorId;
  readonly via: "engine" | "local";
}

/**
 * The editors the menu lists. The engine's come first in its order, then the local ones it lacks, and
 * the one opened last moves first while it is still offered. An editor both offer stays the engine's.
 */
export function editorMenu(
  engine: ReadonlyArray<EditorId>,
  local: ReadonlyArray<EditorId>,
  lastPick: string | null,
): ReadonlyArray<MenuEditor> {
  const all: ReadonlyArray<MenuEditor> = [
    ...engine.map((id) => ({ id, via: "engine" as const })),
    ...local.filter((id) => !engine.includes(id)).map((id) => ({ id, via: "local" as const })),
  ];
  const first = all.find((editor) => editor.id === lastPick);
  return first === undefined ? all : [first, ...all.filter((editor) => editor !== first)];
}

export const editorLabel = (id: EditorId): string =>
  EDITORS.find((editor) => editor.id === id)?.label ?? id;
