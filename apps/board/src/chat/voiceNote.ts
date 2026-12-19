const PREFERRED_AUDIO_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4",
] as const;

export function pickAudioMimeType(isSupported: (mimeType: string) => boolean): string | null {
  return PREFERRED_AUDIO_TYPES.find((mime) => isSupported(mime)) ?? null;
}

export function audioExtensionForMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes("ogg")) return "ogg";
  if (lower.includes("mp4")) return "m4a";
  return "webm";
}

export function buildVoiceNoteFile(
  chunks: ReadonlyArray<BlobPart>,
  mimeType: string,
  nowMs = Date.now(),
): File {
  const cleanMime = mimeType === "" ? "audio/webm" : mimeType;
  const ext = audioExtensionForMime(cleanMime);
  const stamp = new Date(nowMs).toISOString().replaceAll(":", "-").replace(/\..+$/, "");
  return new File([...chunks], `voice-note-${stamp}.${ext}`, { type: cleanMime });
}

export function formatVoiceDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}
