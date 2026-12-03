import type { RecorderHost, RecorderSnapshot } from "../connection/engineState";
import {
  brightnessGrid,
  FIRST_RULE,
  GRID_HEIGHT,
  GRID_WIDTH,
  nextShot,
  type ShotRule,
} from "./screenShots";

/** Long edge of a saved screenshot. Claude reads up to 1568 px without scaling it down. */
const LONG_EDGE = 1568;
const WEBP_QUALITY = 0.8;

// Chromium exposes it on Window too; TypeScript's DOM lib types it only for workers.
declare const MediaStreamTrackProcessor: new (init: { readonly track: MediaStreamTrack }) => {
  readonly readable: ReadableStream<VideoFrame>;
};

interface Live {
  readonly callId: string;
  readonly stream: MediaStream;
  /** The newest frame. Chromium sends none while the picture holds still, so it is kept. */
  latest: VideoFrame | null;
  rule: ShotRule;
}

/** The one capture this window runs. A reload ends it, and main then hears `lost`. */
let live: Live | null = null;
let before = { active: false, on: false };

export function closeScreen() {
  const current = live;
  live = null;
  current?.latest?.close();
  for (const track of current?.stream.getTracks() ?? []) track.stop();
}

async function keepLatest(current: Live, track: MediaStreamTrack) {
  const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done || live !== current) {
      value?.close();
      return;
    }
    current.latest?.close();
    current.latest = value;
  }
}

/** Opens the source the user picked for `callId`. Null once capturing, otherwise why not. */
export async function openScreen(
  recorder: RecorderHost,
  callId: string,
  sourceId: string,
): Promise<string | null> {
  if (!(await recorder.pickScreen(sourceId))) {
    return "That window or screen is no longer there. Pick again.";
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      audio: false,
      video: { width: { max: LONG_EDGE }, height: { max: LONG_EDGE }, frameRate: { max: 1 } },
    });
  } catch (cause) {
    return `The screen could not be captured. ${String(cause)}`;
  }
  const [track] = stream.getVideoTracks();
  if (track === undefined) return "The screen could not be captured.";
  closeScreen();
  const current: Live = { callId, stream, latest: null, rule: FIRST_RULE };
  live = current;
  // Fires when the window closes or Chromium loses the source; audio records on.
  track.addEventListener("ended", () => {
    if (live !== current) return;
    closeScreen();
    recorder.screenOff("closed");
  });
  void keepLatest(current, track);
  return null;
}

/** Answers main's sample at `t` with a screenshot when the change rule saves this frame. */
export async function sampleScreen(recorder: RecorderHost, t: number) {
  const current = live;
  const frame = current?.latest;
  if (current == null || frame == null) return;
  const grid = new OffscreenCanvas(GRID_WIDTH, GRID_HEIGHT).getContext("2d", {
    willReadFrequently: true,
  });
  if (grid === null) return;
  grid.drawImage(frame, 0, 0, GRID_WIDTH, GRID_HEIGHT);
  const next = nextShot(
    current.rule,
    brightnessGrid(grid.getImageData(0, 0, GRID_WIDTH, GRID_HEIGHT).data),
    t,
  );
  current.rule = next.rule;
  if (!next.save) return;
  const scale = Math.min(1, LONG_EDGE / Math.max(frame.displayWidth, frame.displayHeight));
  const width = Math.round(frame.displayWidth * scale);
  const height = Math.round(frame.displayHeight * scale);
  const canvas = new OffscreenCanvas(width, height);
  const picture = canvas.getContext("2d");
  if (picture === null) return;
  picture.drawImage(frame, 0, 0, width, height);
  const webp = await canvas.convertToBlob({ type: "image/webp", quality: WEBP_QUALITY });
  recorder.screenShot(t, await webp.arrayBuffer());
}

/** Ends the capture when main's recording or its screenshots end, and tells main when a reload lost it. */
export function followSnapshot(recorder: RecorderHost, { state }: RecorderSnapshot) {
  const active = state.status !== "idle";
  const on = state.status === "recording" && state.screen?.status === "on";
  const refused = live !== null && state.status === "idle" && state.failed?.callId === live.callId;
  if ((before.active && !active) || (before.on && !on) || refused) closeScreen();
  else if (on && live === null) recorder.screenOff("lost");
  before = { active, on };
}
