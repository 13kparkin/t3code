import { Mic, Square } from "lucide-react";
import { useCallback, useRef, useState } from "react";

import { buildVoiceNoteFile, formatVoiceDuration, pickAudioMimeType } from "./voiceNote";

const ROUND_BUTTON = "grid size-7 shrink-0 place-items-center rounded-full";

/** Records an audio voice note directly in the composer and attaches it as a file. */
export function VoiceNoteButton({
  onAttach,
  onError,
}: {
  onAttach: (added: File[]) => void;
  onError: (message: string) => void;
}) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const mountedRef = useRef(true);
  const startingRef = useRef(false);

  const cleanup = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
  }, []);

  const bindLifecycle = useCallback(
    (node: HTMLButtonElement | null) => {
      if (node === null) return;
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        const recorder = recorderRef.current;
        if (recorder !== null && recorder.state !== "inactive") {
          recorder.onstop = null;
          recorder.stop();
        }
        cleanup();
      };
    },
    [cleanup],
  );

  const stop = () => {
    const recorder = recorderRef.current;
    if (recorder !== null && recorder.state !== "inactive") recorder.stop();
    else cleanup();
    setRecording(false);
    setSeconds(0);
  };

  const start = async () => {
    if (startingRef.current || recorderRef.current !== null) return;
    const mediaDevices = navigator.mediaDevices;
    const Recorder = globalThis.MediaRecorder;
    if (mediaDevices === undefined || Recorder === undefined) {
      onError("Voice notes are not supported in this browser.");
      return;
    }
    startingRef.current = true;
    try {
      const stream = await mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const mimeType = pickAudioMimeType((candidate) => Recorder.isTypeSupported(candidate));
      const recorder =
        mimeType === null ? new Recorder(stream) : new Recorder(stream, { mimeType });
      streamRef.current = stream;
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const chunks = chunksRef.current;
        const usedMime = recorder.mimeType || mimeType || "audio/webm";
        cleanup();
        if (chunks.length > 0) onAttach([buildVoiceNoteFile(chunks, usedMime)]);
      };
      recorder.start();
      setSeconds(0);
      setRecording(true);
      timerRef.current = window.setInterval(() => setSeconds((value) => value + 1), 1000);
    } catch {
      cleanup();
      setRecording(false);
      onError("Could not access the microphone.");
    } finally {
      startingRef.current = false;
    }
  };

  if (recording) {
    return (
      <button
        ref={bindLifecycle}
        type="button"
        aria-label={`Stop voice note (${formatVoiceDuration(seconds)})`}
        onClick={stop}
        className="flex h-7 shrink-0 items-center gap-1 rounded-full bg-red-500/20 px-2 text-[11px] tabular-nums text-red-300 hover:bg-red-500/30"
      >
        <Square className="size-2.5 fill-current" aria-hidden />
        {formatVoiceDuration(seconds)}
      </button>
    );
  }

  return (
    <button
      ref={bindLifecycle}
      type="button"
      aria-label="Record voice note"
      onClick={() => void start()}
      className={`${ROUND_BUTTON} text-muted hover:bg-hover hover:text-fg`}
    >
      <Mic className="size-3.5" aria-hidden />
    </button>
  );
}
