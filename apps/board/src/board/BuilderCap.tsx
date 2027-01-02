import { useState } from "react";

import { parseBuilderCap } from "../domain/builderCap";

/** One builder cap: how many run, and the editable most at once. */
export function BuilderCap({
  label,
  testId,
  count,
  saved,
  max,
  onSave,
}: {
  label: string;
  testId: string;
  count: number;
  saved: number;
  max: number;
  /** Resolves to the failure text, or null once saved. */
  onSave: (cap: number) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const text = draft ?? String(saved);
  const commit = () => {
    if (draft === null) return;
    const cap = parseBuilderCap(text, max);
    setDraft(null);
    if (cap === null) {
      setError(`The cap is a whole number from 1 to ${max}.`);
      return;
    }
    setError(null);
    if (cap !== saved) void onSave(cap).then(setError);
  };
  return (
    <span className="inline-flex flex-col items-end">
      <span>
        <span data-testid={testId} className={count > saved ? "text-red-400" : "text-fg"}>
          {count} of{" "}
        </span>
        <input
          data-testid={`${testId}-cap`}
          aria-label={label}
          inputMode="numeric"
          value={text}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
          onPointerDown={(event) => event.stopPropagation()}
          className="w-8 rounded border border-line bg-transparent px-1 text-center text-fg"
        />
      </span>
      {error !== null && (
        <span role="alert" className="text-[11px] break-words text-red-400">
          {error}
        </span>
      )}
    </span>
  );
}
