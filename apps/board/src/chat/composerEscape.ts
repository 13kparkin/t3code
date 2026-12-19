export type ComposerEscapeAction = "close-menu" | "cancel-edit" | "stop-turn" | "none";

export function composerEscapeAction(input: {
  readonly open: boolean;
  readonly editing: boolean;
  readonly live: boolean;
}): ComposerEscapeAction {
  if (input.open) return "close-menu";
  if (input.editing) return "cancel-edit";
  if (input.live) return "stop-turn";
  return "none";
}
