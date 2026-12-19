import { RegistryContext } from "@effect/atom-react";
import {
  createPreviewFramePainter,
  createPreviewStreamClient,
  previewStreamControlLabel,
  type PreviewStreamControl,
  previewStreamHostSetupMessage,
  type PreviewStreamViewport,
} from "@t3tools/client-runtime/preview/server-browser-stream";
import type { EnvironmentId, PreviewStreamHostSetup } from "@t3tools/contracts";
import { useCallback, useContext, useLayoutEffect, useRef, useState } from "react";

import { Notice } from "../artifacts/Notice";
import type { AgentTabRef } from "./browserTabs";
import { previewStreamAccessAtom, usePreviewStreamAccess } from "./previewStream";
import {
  computeStreamCap,
  RESIZE_THROTTLE_MS,
  shouldUpdateStreamCap,
  type StreamCap,
} from "./streamCap";

/** A refused ticket is minted again. Past this many refusals without a frame, the stream is not coming. */
const MAX_REFUSALS = 3;

/** A watch-only live view of one agent tab, drawn from the engine's preview stream with steady sizing. */
export function AgentStream({
  environmentId,
  target,
  compact = false,
  onCanvasReady,
}: {
  environmentId: EnvironmentId;
  target: AgentTabRef;
  compact?: boolean;
  onCanvasReady?: (canvas: HTMLCanvasElement | null) => void;
}) {
  const registry = useContext(RegistryContext);
  const access = usePreviewStreamAccess(environmentId);
  const [painted, setPainted] = useState(false);
  const [control, setControl] = useState<PreviewStreamControl | null>(null);
  const [viewport, setViewport] = useState<PreviewStreamViewport | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [setup, setSetup] = useState<PreviewStreamHostSetup | null>(null);
  const onCanvasReadyRef = useRef(onCanvasReady);
  useLayoutEffect(() => {
    onCanvasReadyRef.current = onCanvasReady;
  }, [onCanvasReady]);
  const { threadId, tabId } = target;

  // A new ticket gives a new `access`, which starts a new stream.
  const connect = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      onCanvasReadyRef.current?.(canvas);
      const box = canvas?.parentElement;
      if (canvas === null || !box || access === null) return;
      const initialRect = box.getBoundingClientRect();
      let currentCap: StreamCap | null = computeStreamCap(
        initialRect.width,
        initialRect.height,
        window.devicePixelRatio,
      );
      let pendingTimer: number | undefined;
      let refusals = 0;

      const painter = createPreviewFramePainter(canvas, () => {
        refusals = 0;
        setPainted(true);
      });
      const client = createPreviewStreamClient(
        {
          access,
          threadId,
          tabId,
          maxWidth: currentCap?.width ?? Math.max(1, Math.round(initialRect.width)),
          maxHeight: currentCap?.height ?? Math.max(1, Math.round(initialRect.height)),
          interactive: false,
        },
        {
          onFrame: painter.paint,
          onViewport: setViewport,
          onConnectedChange: () => undefined,
          onControl: setControl,
          onUnauthorized: () => {
            refusals += 1;
            if (refusals >= MAX_REFUSALS) setProblem("The engine refused the stream.");
            else registry.refresh(previewStreamAccessAtom(environmentId));
          },
          onGone: () => setProblem("This tab closed."),
          onHostSetup: setSetup,
        },
      );

      const observer = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const next = computeStreamCap(
          entry.contentRect.width,
          entry.contentRect.height,
          window.devicePixelRatio,
        );
        if (next === null || !shouldUpdateStreamCap(currentCap, next)) return;
        if (pendingTimer !== undefined) window.clearTimeout(pendingTimer);
        pendingTimer = window.setTimeout(() => {
          pendingTimer = undefined;
          if (client.setFrameCap(next.width, next.height)) currentCap = next;
        }, RESIZE_THROTTLE_MS);
      });
      observer.observe(box);

      return () => {
        if (pendingTimer !== undefined) window.clearTimeout(pendingTimer);
        observer.disconnect();
        onCanvasReadyRef.current?.(null);
        client.stop();
        painter.stop();
      };
    },
    [access, threadId, tabId, environmentId, registry],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1 overflow-hidden bg-bg">
        <canvas
          ref={connect}
          data-testid="agent-stream"
          data-painted={painted}
          data-viewport-width={viewport?.width}
          data-viewport-height={viewport?.height}
          aria-label="Agent tab"
          className={`block size-full touch-none object-contain ${painted ? "opacity-100" : "opacity-0"}`}
        />
        {!painted && problem === null && setup === null && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <Notice>Connecting to the tab</Notice>
          </div>
        )}
        {problem !== null && (
          <div className="absolute inset-0 grid place-items-center">
            <Notice tone="text-red-300">{problem}</Notice>
          </div>
        )}
        {setup !== null && (
          <div className="absolute inset-0 flex items-center justify-center px-4 py-3 text-[12px] text-muted">
            <div>
              <p>{previewStreamHostSetupMessage(setup)}</p>
              <code className="mt-1 block rounded bg-hover px-1.5 py-1 font-mono text-fg">
                {setup.command}
              </code>
            </div>
          </div>
        )}
      </div>
      {!compact && (
        <p className="flex items-center justify-between border-t border-line px-3 py-1 text-[11px] text-muted">
          <span>{previewStreamControlLabel(control)}</span>
          {viewport !== null && (
            <span className="tabular-nums text-faint">
              {viewport.width}×{viewport.height}
            </span>
          )}
        </p>
      )}
    </div>
  );
}
