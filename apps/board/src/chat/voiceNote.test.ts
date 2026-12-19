import { describe, expect, it } from "vite-plus/test";

import {
  audioExtensionForMime,
  buildVoiceNoteFile,
  formatVoiceDuration,
  pickAudioMimeType,
} from "./voiceNote";

describe("voiceNote", () => {
  it("picks the first supported audio MIME type or null", () => {
    expect(pickAudioMimeType((mime) => mime === "audio/ogg;codecs=opus")).toBe(
      "audio/ogg;codecs=opus",
    );
    expect(pickAudioMimeType(() => false)).toBeNull();
  });

  it("maps MIME types to extensions and builds named audio files", () => {
    expect(audioExtensionForMime("audio/webm;codecs=opus")).toBe("webm");
    expect(audioExtensionForMime("audio/ogg;codecs=opus")).toBe("ogg");
    expect(audioExtensionForMime("audio/mp4")).toBe("m4a");
    const file = buildVoiceNoteFile(
      [new Uint8Array([1, 2, 3])],
      "audio/webm",
      Date.UTC(2026, 11, 19, 9, 30, 0),
    );
    expect(file.name).toBe("voice-note-2026-12-19T09-30-00.webm");
    expect(file.type).toBe("audio/webm");
    expect(file.size).toBe(3);
  });

  it("formats elapsed seconds as M:SS", () => {
    expect(formatVoiceDuration(0)).toBe("0:00");
    expect(formatVoiceDuration(9)).toBe("0:09");
    expect(formatVoiceDuration(125)).toBe("2:05");
  });
});
