import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";
import { createPortal } from "react-dom";

import type { ScreenSource } from "../connection/engineState";
import { screenSourcesAtom } from "./callAtoms";

/** Lists the windows and screens main can capture. `onPick` resolves to why it failed, or null to close. */
export function ScreenPicker({
  onPick,
  onClose,
}: {
  onPick: (id: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const sources = useAtomValue(screenSourcesAtom);
  const [failure, setFailure] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const pick = async (id: string) => {
    setPicking(true);
    const failed = await onPick(id);
    setPicking(false);
    if (failed === null) onClose();
    else setFailure(failed);
  };
  const group = (kind: ScreenSource["kind"], title: string) => {
    const listed = (sources ?? []).filter((source) => source.kind === kind);
    if (listed.length === 0) return null;
    return (
      <div className="flex flex-col gap-1.5">
        <h3 className="text-[12px] font-semibold text-muted">{title}</h3>
        <ul className="grid grid-cols-3 gap-2">
          {listed.map((source) => (
            <li key={source.id}>
              <button
                type="button"
                disabled={picking}
                onClick={() => void pick(source.id)}
                className="flex w-full flex-col gap-1 rounded-md border border-line p-1.5 text-left hover:bg-hover disabled:opacity-50"
              >
                <img src={source.thumbnail} alt="" className="aspect-video w-full object-contain" />
                <span className="truncate text-[11px]">{source.name}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  };
  return createPortal(
    <div
      className="fixed inset-0 z-30 grid place-items-center bg-black/50"
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Pick what to capture"
        className="flex max-h-[85vh] w-[560px] max-w-[92vw] flex-col gap-3 overflow-y-auto rounded-xl border border-line bg-panel p-4 shadow-panel"
      >
        <h2 className="text-[15px] font-semibold">Pick what to capture</h2>
        <p className="text-muted">
          The board takes a screenshot of it when it changes. No video is saved. A minimized window
          is not listed; restore it and open this again.
        </p>
        {sources === null && <p className="text-muted">Listing windows…</p>}
        {group("screen", "Screens")}
        {sources !== null && sources.some((source) => source.kind === "screen") && (
          <p className="text-[11px] text-faint">
            Everything on a screen is captured, including notifications.
          </p>
        )}
        {group("window", "Windows")}
        {failure !== null && (
          <p role="alert" className="text-[11px] break-words text-red-400">
            {failure}
          </p>
        )}
        <div className="flex justify-end">
          <button type="button" autoFocus onClick={onClose} className="text-muted hover:text-fg">
            Cancel
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
