import { Eye, EyeOff, KeyRound, X } from "lucide-react";

import { maskSecretValue, type SecretChip } from "./pastedSecrets";

/** Warning chips for API keys/tokens detected on paste; kept only in memory until explicitly pasted or removed. */
export function SecretChips({
  chips,
  onToggleReveal,
  onPasteAsIs,
  onRemove,
}: {
  chips: ReadonlyArray<SecretChip>;
  onToggleReveal: (id: number) => void;
  onPasteAsIs: (chip: SecretChip) => void;
  onRemove: (id: number) => void;
}) {
  if (chips.length === 0) return null;
  return (
    <div
      data-testid="pasted-secret-chips"
      className="flex flex-col gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-1.5 text-[11px]"
    >
      <p className="px-1 text-amber-200">
        Possible API key detected: kept out of your message until you choose.
      </p>
      <ul className="flex flex-col gap-1">
        {chips.map((chip) => (
          <li
            key={chip.id}
            className="flex items-center gap-1.5 rounded bg-panel/80 px-2 py-1 text-fg"
          >
            <KeyRound className="size-3 shrink-0 text-amber-300" aria-hidden />
            <span className="shrink-0 font-medium">{chip.name}</span>
            <code data-broadcast-private className="min-w-0 flex-1 truncate font-mono text-muted">
              {chip.revealed ? chip.value : maskSecretValue(chip.value)}
            </code>
            <button
              type="button"
              aria-label={chip.revealed ? `Hide ${chip.name}` : `Reveal ${chip.name}`}
              onClick={() => onToggleReveal(chip.id)}
              className="grid size-5 shrink-0 place-items-center rounded text-muted hover:bg-hover hover:text-fg"
            >
              {chip.revealed ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
            </button>
            <button
              type="button"
              onClick={() => onPasteAsIs(chip)}
              className="shrink-0 rounded px-1.5 py-0.5 text-amber-200 hover:bg-hover"
            >
              Paste as-is
            </button>
            <button
              type="button"
              aria-label={`Remove ${chip.name}`}
              onClick={() => onRemove(chip.id)}
              className="grid size-5 shrink-0 place-items-center rounded text-muted hover:bg-hover hover:text-fg"
            >
              <X className="size-3" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
