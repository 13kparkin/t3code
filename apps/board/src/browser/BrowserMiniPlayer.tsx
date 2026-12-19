import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { Maximize2, X } from "lucide-react";
import { useContext } from "react";

import { filesViewAtom } from "../state/filesView";
import { engineEnvironmentIdAtom } from "../state/projects";
import { AgentStream } from "./AgentStream";
import { miniPlayerOpenAtom, setMiniPlayerOpen } from "./browserControls";
import { browserAtom, showAgents } from "./browserTabs";

/** Compact floating PiP view of the active agent browser tab while viewing the board. */
export function BrowserMiniPlayer() {
  const registry = useContext(RegistryContext);
  const open = useAtomValue(miniPlayerOpenAtom);
  const surface = useAtomValue(filesViewAtom).surface;
  const environmentId = useAtomValue(engineEnvironmentIdAtom);
  const agentTab = useAtomValue(browserAtom).agentTab;

  if (!open || surface === "agents" || environmentId === null || agentTab === null) return null;

  return (
    <aside
      aria-label="Browser mini-player"
      data-testid="browser-mini-player"
      className="fixed right-4 bottom-24 z-30 flex h-48 w-72 flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-panel"
    >
      <div className="flex items-center justify-between border-b border-line px-2 py-1 text-[11px] text-muted">
        <span className="truncate">Agent browser · {agentTab.tabId}</span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-label="Expand browser"
            onClick={() => showAgents(registry)}
            className="grid size-5 place-items-center rounded hover:bg-hover hover:text-fg"
          >
            <Maximize2 className="size-3" />
          </button>
          <button
            type="button"
            aria-label="Close mini-player"
            onClick={() => setMiniPlayerOpen(registry, false)}
            className="grid size-5 place-items-center rounded hover:bg-hover hover:text-fg"
          >
            <X className="size-3" />
          </button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <AgentStream
          key={`${agentTab.threadId}/${agentTab.tabId}`}
          environmentId={environmentId}
          target={agentTab}
          compact
        />
      </div>
    </aside>
  );
}
