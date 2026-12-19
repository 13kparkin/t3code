import { ChevronDown, ChevronUp, X } from "lucide-react";
import { type FormEvent, useState } from "react";

import { browserHost } from "./host";
import { iconButton } from "./styles";

/** Compact find-in-page bar for native Electron browser tabs. */
export function FindBar({ tabId, onClose }: { tabId: string; onClose: () => void }) {
  const [query, setQuery] = useState("");

  const find = (text: string, forward: boolean, findNext: boolean) => {
    if (text === "") {
      browserHost?.stopFind?.(tabId);
      return;
    }
    browserHost?.find?.(tabId, text, { forward, findNext });
  };

  const close = () => {
    browserHost?.stopFind?.(tabId);
    onClose();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    find(query, true, true);
  };

  return (
    <form
      onSubmit={submit}
      role="search"
      aria-label="Find in page"
      className="flex items-center gap-1 border-b border-line bg-panel px-2 py-1"
    >
      <input
        autoFocus
        type="text"
        value={query}
        onChange={(event) => {
          const next = event.target.value;
          setQuery(next);
          find(next, true, false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            close();
          } else if (event.key === "Enter" && event.shiftKey) {
            event.preventDefault();
            find(query, false, true);
          }
        }}
        placeholder="Find in page"
        aria-label="Find in page"
        className="min-w-0 flex-1 rounded-md border border-line bg-bg px-2 py-0.5 text-[12px] text-fg outline-none placeholder:text-faint focus:border-focus"
      />
      <button
        type="button"
        aria-label="Previous match"
        disabled={query === ""}
        onClick={() => find(query, false, true)}
        className={iconButton}
      >
        <ChevronUp className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label="Next match"
        disabled={query === ""}
        onClick={() => find(query, true, true)}
        className={iconButton}
      >
        <ChevronDown className="size-3.5" />
      </button>
      <button type="button" aria-label="Close find bar" onClick={close} className={iconButton}>
        <X className="size-3.5" />
      </button>
    </form>
  );
}
