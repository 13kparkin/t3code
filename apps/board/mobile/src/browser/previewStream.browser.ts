import {
  createStreamCapController,
  type StreamCap,
  type StreamCapLimits,
} from "@agent-board/app/browser/streamCap";
import {
  createPreviewFramePainter,
  createPreviewStreamClient,
  type PreviewStreamClient,
} from "@t3tools/client-runtime/preview/server-browser-stream";

import type { PreviewStreamConfig, PreviewStreamMessage } from "./previewStreamDocument";

declare global {
  interface Window {
    ReactNativeWebView: { postMessage: (message: string) => void };
  }
}

const MOBILE_STREAM_LIMITS: StreamCapLimits = {
  maxDpr: 2,
  motionHeadroomScale: 2,
  maxWidth: 1920,
  maxHeight: 1920,
};

interface ActiveViewer {
  readonly stop: () => void;
  readonly setPaused: (paused: boolean) => void;
}

let activeViewer: ActiveViewer | null = null;

export function stop(): void {
  activeViewer?.stop();
  activeViewer = null;
}

export function setPaused(paused: boolean): void {
  activeViewer?.setPaused(paused);
}

export function start(config: PreviewStreamConfig): void {
  stop();
  const post = (message: PreviewStreamMessage) => {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- The native WebView bridge takes one string.
    window.ReactNativeWebView.postMessage(JSON.stringify(message));
  };

  document.body.style.background = config.background;
  const container = document.createElement("div");
  const canvas = document.createElement("canvas");
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Agent browser tab");
  container.append(canvas);
  document.body.replaceChildren(container);

  let stopped = false;
  let paused = false;
  let client: PreviewStreamClient | null = null;

  const painter = createPreviewFramePainter(canvas, () => {
    if (!stopped) post({ type: "status", status: "streaming" });
  });

  const connect = (cap: StreamCap) => {
    if (stopped) return;
    client?.stop();
    client = createPreviewStreamClient(
      {
        access: config.access,
        threadId: config.threadId,
        tabId: config.tabId,
        maxWidth: cap.width,
        maxHeight: cap.height,
        interactive: false,
        paused,
      },
      {
        onFrame: painter.paint,
        onViewport: (viewport) => {
          if (!stopped) post({ type: "viewport", width: viewport.width, height: viewport.height });
        },
        onConnectedChange: () => undefined,
        onControl: (control) => {
          if (!stopped) post({ type: "control", ...control });
        },
        onUnauthorized: () => {
          if (!stopped) post({ type: "unauthorized" });
        },
        onGone: () => {
          if (!stopped) post({ type: "gone" });
        },
        onHostSetup: (setup) => {
          if (!stopped) post({ type: "hostSetup", ...setup });
        },
        onUnavailable: (reason) => {
          if (!stopped) post({ type: "unavailable", reason });
        },
      },
    );
  };

  const controller = createStreamCapController({
    limits: MOBILE_STREAM_LIMITS,
    setLiveCap: (cap) => client?.setFrameCap(cap.width, cap.height) ?? false,
    onReconnect: (cap) => {
      connect(cap);
    },
  });

  post({ type: "status", status: "connecting" });
  const rect = container.getBoundingClientRect();
  controller.measure(rect.width, rect.height, window.devicePixelRatio || 1);

  const observer = new ResizeObserver((entries) => {
    const entry = entries[0];
    if (!entry || stopped) return;
    controller.measure(
      entry.contentRect.width,
      entry.contentRect.height,
      window.devicePixelRatio || 1,
    );
  });
  observer.observe(container);

  activeViewer = {
    setPaused: (nextPaused) => {
      paused = nextPaused;
      client?.setPaused(nextPaused);
    },
    stop: () => {
      stopped = true;
      observer.disconnect();
      controller.dispose();
      client?.stop();
      client = null;
      painter.stop();
    },
  };
}
