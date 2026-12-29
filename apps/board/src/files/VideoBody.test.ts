import { isWorkspaceVideoPreviewPath } from "@t3tools/shared/filePreview";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  activeVideoSrc,
  attachVideoLifecycle,
  INITIAL_VIDEO_PLAYBACK,
  syncVideoSource,
  type VideoLifecycleTarget,
  videoPlaybackFailed,
  videoPlaybackPlayed,
  videoPlaybackRetried,
  videoPlaybackStopped,
} from "./VideoBody";

describe("video preview path classification", () => {
  it.each(["demo.mp4", "clips/walk.webm", "recordings/screen.mov", "capture.mkv"])(
    "Given %s, then it routes to the video viewer",
    (path) => {
      expect(isWorkspaceVideoPreviewPath(path)).toBe(true);
    },
  );

  it.each(["go.mod", "playlist.asx", "notes.md", "shot.png"])(
    "Given %s, then it does not route to the video viewer",
    (path) => {
      expect(isWorkspaceVideoPreviewPath(path)).toBe(false);
    },
  );
});

describe("video playback state", () => {
  it("Given a re-signed URL while playing, then it keeps the active source until paused", () => {
    const v1 = "http://127.0.0.1:3773/api/assets/v1";
    const v2 = "http://127.0.0.1:3773/api/assets/v2";

    let state = videoPlaybackPlayed(INITIAL_VIDEO_PLAYBACK, v1);
    state = syncVideoSource(state, v2);
    expect(activeVideoSrc(state, v2)).toBe(v1);

    state = videoPlaybackStopped(state);
    state = syncVideoSource(state, v2);
    expect(activeVideoSrc(state, v2)).toBe(v2);
  });

  it("Given a decode error on the latest URL, then it marks the URL failed and Retry increments loadAttempt", () => {
    const url = "http://127.0.0.1:3773/api/assets/bad";

    let state = videoPlaybackPlayed(INITIAL_VIDEO_PLAYBACK, url);
    state = videoPlaybackFailed(state, url);
    expect(state.playing).toBe(false);
    expect(state.failedSrc).toBe(url);

    const retried = videoPlaybackRetried(state);
    expect(retried.failedSrc).toBeNull();
    expect(retried.playbackSource).toBeNull();
    expect(retried.loadAttempt).toBe(state.loadAttempt + 1);
  });

  it("Given a decode error on a stale URL after re-sign, then it falls through to the newer URL without marking it failed", () => {
    const v1 = "http://127.0.0.1:3773/api/assets/v1";
    const v2 = "http://127.0.0.1:3773/api/assets/v2";

    let state = videoPlaybackPlayed(INITIAL_VIDEO_PLAYBACK, v1);
    state = videoPlaybackFailed(state, v2);
    expect(state.failedSrc).toBeNull();
    expect(activeVideoSrc(state, v2)).toBe(v2);
  });
});

describe("attachVideoLifecycle", () => {
  function createFakeVideo() {
    const docListeners = new Map<string, Set<EventListener>>();
    const videoListeners = new Map<string, Set<EventListener>>();
    const pause = vi.fn();
    const removeAttribute = vi.fn();
    const load = vi.fn();
    let inFullscreen = false;
    let inPip = false;
    const doc = {
      hidden: false,
      get pictureInPictureElement(): VideoLifecycleTarget | null {
        return inPip ? video : null;
      },
      get fullscreenElement() {
        return inFullscreen ? { contains: (node: VideoLifecycleTarget) => node === video } : null;
      },
      addEventListener: (type: string, listener: EventListener) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)?.add(listener);
      },
      removeEventListener: (type: string, listener: EventListener) => {
        docListeners.get(type)?.delete(listener);
      },
      emit: (type: string) => {
        for (const listener of docListeners.get(type) ?? []) listener(new Event(type));
      },
    };
    const video = {
      ownerDocument: doc,
      isConnected: false,
      webkitDisplayingFullscreen: false,
      pause,
      removeAttribute,
      load,
      addEventListener: (type: string, listener: EventListener) => {
        if (!videoListeners.has(type)) videoListeners.set(type, new Set());
        videoListeners.get(type)?.add(listener);
      },
      removeEventListener: (type: string, listener: EventListener) => {
        videoListeners.get(type)?.delete(listener);
      },
      emit: (type: string) => {
        for (const listener of videoListeners.get(type) ?? []) listener(new Event(type));
      },
    };
    return {
      doc,
      video,
      docListeners,
      videoListeners,
      setFullscreen: (active: boolean) => {
        inFullscreen = active;
      },
      setPip: (active: boolean) => {
        inPip = active;
      },
    };
  }

  it("pauses when the document becomes hidden unless fullscreen or Picture-in-Picture is active", () => {
    const { doc, video, setFullscreen, setPip } = createFakeVideo();
    const onDetach = vi.fn();
    const detach = attachVideoLifecycle(video, onDetach);

    doc.hidden = true;
    setFullscreen(true);
    doc.emit("visibilitychange");
    expect(video.pause).not.toHaveBeenCalled();

    setFullscreen(false);
    setPip(true);
    doc.emit("visibilitychange");
    expect(video.pause).not.toHaveBeenCalled();

    setPip(false);
    video.webkitDisplayingFullscreen = true;
    doc.emit("visibilitychange");
    expect(video.pause).not.toHaveBeenCalled();

    video.webkitDisplayingFullscreen = false;
    doc.emit("visibilitychange");
    expect(video.pause).toHaveBeenCalledTimes(1);

    detach();
    expect(onDetach).toHaveBeenCalledTimes(1);
    expect(video.pause).toHaveBeenCalledTimes(2);
  });

  it("pauses after leaving picture-in-picture if the tab stays hidden, and cleans up listeners on detach", () => {
    vi.useFakeTimers();
    try {
      const { doc, video, docListeners, videoListeners } = createFakeVideo();
      const onDetach = vi.fn();
      const detach = attachVideoLifecycle(video, onDetach);

      doc.hidden = true;
      video.emit("leavepictureinpicture");
      expect(video.pause).not.toHaveBeenCalled();
      vi.advanceTimersByTime(500);
      expect(video.pause).toHaveBeenCalledTimes(1);

      detach();
      for (const set of docListeners.values()) expect(set.size).toBe(0);
      for (const set of videoListeners.values()) expect(set.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
