import { detectPastedSecrets } from "@t3tools/client-runtime/secret-request";

export interface SecretChip {
  readonly id: number;
  readonly name: string;
  readonly value: string;
  readonly revealed: boolean;
}

export function detectSecretChips(
  plainText: string,
  current: ReadonlyArray<SecretChip>,
): { readonly chips: ReadonlyArray<SecretChip>; readonly remainingText: string } | null {
  const result = detectPastedSecrets(plainText);
  if (result === null || result.secrets.length === 0) return null;
  let nextId = (current.at(-1)?.id ?? 0) + 1;
  const added = result.secrets.map((secret): SecretChip => ({
    id: nextId++,
    name: secret.name ?? "API_KEY",
    value: secret.value,
    revealed: false,
  }));
  return { chips: [...current, ...added], remainingText: result.text };
}

export const toggleSecretReveal = (
  chips: ReadonlyArray<SecretChip>,
  id: number,
): ReadonlyArray<SecretChip> =>
  chips.map((chip) => (chip.id === id ? { ...chip, revealed: !chip.revealed } : chip));

export const removeSecretChip = (
  chips: ReadonlyArray<SecretChip>,
  id: number,
): ReadonlyArray<SecretChip> => chips.filter((chip) => chip.id !== id);

export const maskSecretValue = (value: string): string => {
  if (value.length <= 8) return "••••••••";
  return `${value.slice(0, 4)}••••${value.slice(-4)}`;
};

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
