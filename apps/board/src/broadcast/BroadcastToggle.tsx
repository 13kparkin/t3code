import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { Eye, EyeOff } from "lucide-react";
import { useCallback, useContext } from "react";

import { Tooltip } from "../ui/Tooltip";
import { broadcastModeAtom, observeBroadcastMask, toggleBroadcastMode } from "./broadcast";

/** Header toggle to blur emails, tokens, pairing details, and project names while screen-sharing. */
export function BroadcastToggle() {
  const registry = useContext(RegistryContext);
  const enabled = useAtomValue(broadcastModeAtom);

  const bindMask = useCallback(
    (node: HTMLButtonElement | null) => {
      if (node === null || !enabled) return;
      return observeBroadcastMask(node.ownerDocument);
    },
    [enabled],
  );

  return (
    <Tooltip
      text={
        enabled
          ? "Broadcast mode on: hiding sensitive details"
          : "Broadcast mode: hide emails, tokens, pairing details, and project names"
      }
      side="bottom"
      align="end"
    >
      <button
        ref={bindMask}
        type="button"
        aria-label="Broadcast mode"
        aria-pressed={enabled}
        onClick={() => toggleBroadcastMode(registry)}
        className={`grid size-7 place-items-center rounded-md hover:bg-hover hover:text-fg ${
          enabled ? "bg-amber-500/20 text-amber-300" : "text-muted"
        }`}
      >
        {enabled ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
      </button>
    </Tooltip>
  );
}
