import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext } from "react";

import type { RecorderState, CallScreen } from "../connection/engineState";
import { callPromptAtom, secondAtom, stopRecording, stopScreen } from "./callAtoms";
import { CopyConsentLine } from "./CopyConsentLine";
import { elapsed } from "./recorder";

const SCREEN_SAYS = {
  on: ({ name, shots }: CallScreen) =>
    `Screen: ${name} · ${shots} ${shots === 1 ? "screenshot" : "screenshots"}`,
  full: () => "Screenshot limit reached",
  stopped: () => "Screen capture off",
  closed: () => "Screen capture stopped: the window closed",
  lost: () => "Screen capture stopped when the board reloaded",
} as const satisfies Record<CallScreen["status"], (screen: CallScreen) => string>;

const PILL =
  "shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-muted hover:bg-hover hover:text-fg";

/** Mount only while recording, because its timer ticks once a second while mounted. */
export function RecordingBar({
  state,
}: {
  state: Extract<RecorderState, { status: "recording" }>;
}) {
  const registry = useContext(RegistryContext);
  const now = useAtomValue(secondAtom);
  const { screen } = state;
  return (
    <div
      role="status"
      aria-label="Recording a call"
      className="absolute top-3 left-1/2 z-30 flex w-max max-w-[92%] -translate-x-1/2 items-center gap-2.5 rounded-full border border-line bg-panel py-1 pr-1.5 pl-3 shadow-panel"
    >
      <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-red-500" />
      <span className="min-w-0 truncate font-semibold">{state.title}</span>
      <span className="text-muted tabular-nums">{elapsed(now - Date.parse(state.startedAt))}</span>
      {state.micMissing && (
        <span className="text-amber-300">Microphone off, recording the call only</span>
      )}
      {screen !== null && (
        <span className={`min-w-0 truncate ${screen.status === "on" ? "" : "text-amber-300"}`}>
          {SCREEN_SAYS[screen.status](screen)}
        </span>
      )}
      {screen?.status === "on" && (
        <button type="button" onClick={stopScreen} className={PILL}>
          Stop screen
        </button>
      )}
      {screen !== null && screen.status !== "on" && screen.status !== "full" && (
        <button
          type="button"
          onClick={() => registry.set(callPromptAtom, { kind: "screen", start: null })}
          className={PILL}
        >
          Pick again
        </button>
      )}
      <CopyConsentLine screen={screen !== null} className={PILL} />
      <button
        type="button"
        onClick={stopRecording}
        className="rounded-full bg-fg px-2.5 py-0.5 font-medium text-bg"
      >
        Stop
      </button>
    </div>
  );
}
