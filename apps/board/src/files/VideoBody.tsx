import { useCallback, useState } from "react";

import { Notice } from "../artifacts/Notice";
import { useMediaFileUrl } from "../state/artifacts";
import { absolutePathOf, type FileTarget, nameOf } from "./target";

export interface VideoPlaybackState {
  readonly playbackSource: string | null;
  readonly playing: boolean;
  readonly failedSrc: string | null;
  readonly loadAttempt: number;
}

export const INITIAL_VIDEO_PLAYBACK: VideoPlaybackState = {
  playbackSource: null,
  playing: false,
  failedSrc: null,
  loadAttempt: 0,
};

export const activeVideoSrc = (state: VideoPlaybackState, latestSrc: string): string =>
  state.playbackSource ?? latestSrc;

export const syncVideoSource = (state: VideoPlaybackState, latestSrc: string): VideoPlaybackState =>
  state.playbackSource !== null && state.playbackSource !== latestSrc && !state.playing
    ? { ...state, playbackSource: latestSrc }
    : state;

export const videoPlaybackPlayed = (
  state: VideoPlaybackState,
  latestSrc: string,
): VideoPlaybackState => ({
  ...state,
  playing: true,
  playbackSource: activeVideoSrc(state, latestSrc),
});

export const videoPlaybackStopped = (state: VideoPlaybackState): VideoPlaybackState =>
  state.playing ? { ...state, playing: false } : state;

export const videoPlaybackFailed = (
  state: VideoPlaybackState,
  latestSrc: string,
): VideoPlaybackState => {
  const src = activeVideoSrc(state, latestSrc);
  return {
    ...state,
    playing: false,
    playbackSource: null,
    failedSrc: src === latestSrc ? src : state.failedSrc,
  };
};

export const videoPlaybackRetried = (state: VideoPlaybackState): VideoPlaybackState => ({
  ...state,
  playbackSource: null,
  failedSrc: null,
  loadAttempt: state.loadAttempt + 1,
});

export interface VideoLifecycleTarget {
  readonly ownerDocument: {
    readonly hidden: boolean;
    readonly pictureInPictureElement: unknown;
    readonly fullscreenElement: { contains(node: never): boolean } | null;
    addEventListener(type: string, listener: EventListener): void;
    removeEventListener(type: string, listener: EventListener): void;
  };
  readonly isConnected: boolean;
  readonly webkitDisplayingFullscreen?: boolean;
  pause(): void;
  removeAttribute(name: string): void;
  load(): void;
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}

export function attachVideoLifecycle<V extends VideoLifecycleTarget>(
  video: V,
  onDetach: () => void,
): () => void {
  const document = video.ownerDocument;
  const pauseWhenHidden = () => {
    const shownOutsidePage =
      document.pictureInPictureElement === video ||
      // SAFETY: fullscreenElement.contains checks identity against its own document's video element.
      document.fullscreenElement?.contains(video as never) ||
      ("webkitDisplayingFullscreen" in video && video.webkitDisplayingFullscreen === true);
    if (document.hidden && !shownOutsidePage) video.pause();
  };
  // Chromium's "Back to tab" leaves picture-in-picture just before the tab counts as visible.
  let leaveTimer: ReturnType<typeof setTimeout> | undefined;
  const pauseIfStillHidden = () => {
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(pauseWhenHidden, 500);
  };
  document.addEventListener("visibilitychange", pauseWhenHidden);
  document.addEventListener("fullscreenchange", pauseWhenHidden);
  video.addEventListener("webkitendfullscreen", pauseWhenHidden);
  video.addEventListener("leavepictureinpicture", pauseIfStillHidden);
  return () => {
    document.removeEventListener("visibilitychange", pauseWhenHidden);
    document.removeEventListener("fullscreenchange", pauseWhenHidden);
    video.removeEventListener("webkitendfullscreen", pauseWhenHidden);
    video.removeEventListener("leavepictureinpicture", pauseIfStillHidden);
    clearTimeout(leaveTimer);
    video.pause();
    queueMicrotask(() => {
      if (video.isConnected) return;
      video.removeAttribute("src");
      video.load();
    });
    onDetach();
  };
}

export function VideoBody({ target }: { target: FileTarget }) {
  const url = useMediaFileUrl(target.environmentId, target.mediaThreadId, absolutePathOf(target));
  const [state, setState] = useState<VideoPlaybackState>(INITIAL_VIDEO_PLAYBACK);
  const attachVideo = useCallback(
    (video: HTMLVideoElement | null) =>
      video === null
        ? undefined
        : attachVideoLifecycle(video, () => setState(videoPlaybackStopped)),
    [],
  );

  if (url._tag === "Loading") return <Notice>Loading the video</Notice>;
  if (url._tag === "Failure") {
    return <Notice tone="text-red-300">The engine could not serve this video.</Notice>;
  }

  const latestSrc = url.url;
  const nextState = syncVideoSource(state, latestSrc);
  if (nextState !== state) setState(nextState);

  const src = activeVideoSrc(nextState, latestSrc);
  const fileName = nameOf(target.path);

  if (nextState.failedSrc === src) {
    return (
      <div
        data-testid="video-error"
        role="alert"
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-bg p-6 text-center"
      >
        <p className="text-[13px] text-red-300">Could not play {fileName}.</p>
        <p className="max-w-sm text-[12px] text-muted">
          The format or codec may not be supported here. Try Download or Open in editor.
        </p>
        <button
          type="button"
          onClick={() => setState(videoPlaybackRetried)}
          className="rounded border border-line bg-bg px-3 py-1.5 text-[12px] text-fg hover:bg-hover"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 scrollbar-gutter-both items-center justify-center overflow-auto bg-bg p-4">
      <video
        key={nextState.loadAttempt}
        ref={attachVideo}
        data-testid="viewer-video"
        src={src}
        controls
        playsInline
        preload="metadata"
        aria-label={fileName}
        className="max-h-full max-w-full rounded bg-black outline-none"
        onPlay={() => setState((current) => videoPlaybackPlayed(current, latestSrc))}
        onPause={() => setState(videoPlaybackStopped)}
        onEnded={() => setState(videoPlaybackStopped)}
        onError={() => setState((current) => videoPlaybackFailed(current, latestSrc))}
      />
    </div>
  );
}
