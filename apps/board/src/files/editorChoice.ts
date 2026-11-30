import { EDITORS, type EditorId } from "@t3tools/contracts";

/** An editor the menu offers, and who launches it: the engine, or the desktop app on this PC. */
export interface MenuEditor {
  readonly id: EditorId;
  readonly via: "engine" | "local";
}

/**
 * The editors the menu lists: the engine's in its order, then the local ones it lacks, with the one
 * opened last moved first while it is still offered. An editor both offer stays the engine's.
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
