import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useCallback, useContext } from "react";

import { AddressBar } from "./AddressBar";
import { AgentTabView } from "./AgentTabView";
import { browserFindOpenAtom, shouldOpenFind } from "./browserControls";
import { browserAtom } from "./browserTabs";
import { FindBar } from "./FindBar";
import { browserHost } from "./host";
import { PageArea } from "./PageArea";
import { SystemBrowserBar } from "./SystemBrowserBar";
import type { Surface } from "../state/filesView";

// Two frames: the first commits the view, the second runs after it has been painted. A stable
// function, so a re-render does not run it again.
function markPainted(node: HTMLElement | null) {
  if (node === null) return;
  const frame = requestAnimationFrame(() =>
    requestAnimationFrame(() => performance.mark("board:browser-painted")),
  );
  return () => cancelAnimationFrame(frame);
}

/** What a browser tab of the main view shows: a native page inside Electron, or the engine's agent tabs everywhere. */
export function BrowserSurface({ surface }: { surface: Extract<Surface, "page" | "agents"> }) {
  const registry = useContext(RegistryContext);
  const { tabs } = useAtomValue(browserAtom);
  const findOpen = useAtomValue(browserFindOpenAtom);
  const active = tabs.tabs.find((tab) => tab.id === tabs.activeId) ?? null;

  const bindShortcuts = useCallback(
    (node: HTMLElement | null) => {
      if (node === null) return;
      const cleanupPaint = markPainted(node);
      const onKeyDown = (event: KeyboardEvent) => {
        if (surface === "page" && active !== null && shouldOpenFind(event)) {
          event.preventDefault();
          registry.set(browserFindOpenAtom, true);
        }
      };
      node.addEventListener("keydown", onKeyDown);
      return () => {
        cleanupPaint?.();
        node.removeEventListener("keydown", onKeyDown);
      };
    },
    [surface, active, registry],
  );

  return (
    <div
      ref={bindShortcuts}
      tabIndex={-1}
      aria-label="Browser"
      data-testid="browser-view"
      className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
    >
      {surface === "page" ? (
        <>
          <AddressBar key={active?.id} tab={active} />
          {findOpen && active !== null && (
            <FindBar tabId={active.id} onClose={() => registry.set(browserFindOpenAtom, false)} />
          )}
          <PageArea />
        </>
      ) : (
        <>
          <AgentTabView />
          {browserHost === null && <SystemBrowserBar />}
        </>
      )}
    </div>
  );
}
