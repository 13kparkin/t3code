import * as Schema from "effect/Schema";

import { CallApp, CallId } from "./board";

export { CallId };

export const RecordRequest = Schema.Struct({
  callId: CallId,
  boardId: Schema.String.check(Schema.isMaxLength(200)),
  title: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(80)),
  app: CallApp,
  /** Also takes screenshots of the source the user just picked. Omitted for audio only. */
  screen: Schema.optionalKey(Schema.Boolean),
});
export type RecordRequest = typeof RecordRequest.Type;

/** Why screenshots stopped while the audio records on. */
export const ScreenOff = Schema.Literals(["stopped", "closed", "lost"]);
export type ScreenOff = typeof ScreenOff.Type;

/** A take's screenshots folder, and each file's name by its second of the take's audio. */
export const SCREENS_DIR = "screens";
export const shotFile = (second: number) => `${String(Math.floor(second)).padStart(5, "0")}.webp`;
const SHOT_FILE = /^(\d{5,})\.webp$/;
const ascii = (bytes: Uint8Array, from: number) =>
  String.fromCharCode(...bytes.subarray(from, from + 4));
/** A RIFF container holding WebP, by its first 12 bytes. */
export const isWebp = (bytes: Uint8Array) =>
  bytes.length >= 12 && ascii(bytes, 0) === "RIFF" && ascii(bytes, 8) === "WEBP";
/** The second a screenshot file was taken at, or null for any other file. */
export const shotSecond = (name: string) => {
  const second = SHOT_FILE.exec(name)?.[1];
  return second === undefined ? null : Number(second);
};

/** One screenshot beside the transcript, timed in ms from the call's first take. */
export interface Shot {
  readonly start: number;
  /** Relative to the transcript, as `.screens/<second>.webp`. */
  readonly file: string;
}

/** Where a call's screenshots are copied, beside its transcript. Main builds the path from these. */
export const ScreenTarget = Schema.Struct({
  callId: CallId,
  /** An absolute WSL path with no `.` or `..` part, so the built path stays under it. */
  workspaceRoot: Schema.String.check(
    Schema.isMaxLength(4096),
    Schema.isPattern(/^(?!.*\/\.{1,2}(\/|$))\/[^\0\n]*$/),
  ),
  folder: Schema.String.check(Schema.isPattern(/^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/)),
});
export type ScreenTarget = typeof ScreenTarget.Type;

/** One file of a take on this PC, found by its call and start. Only the names the recorder writes. */
export const RecordingFile = Schema.Struct({
  callId: CallId,
  startedAt: Schema.String.check(Schema.isMaxLength(64)),
  file: Schema.Literals(["me.wav", "them.wav", "recording.json"]),
});
export type RecordingFile = typeof RecordingFile.Type;

/** The most samples one IPC read returns. */
export const WINDOW_SAMPLES = 5 * 60 * 16_000;

const SampleIndex = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
/** Samples `[from, to)` of one track of a take. */
export const TrackRange = Schema.Struct({
  callId: CallId,
  startedAt: RecordingFile.fields.startedAt,
  file: Schema.Literals(["me.wav", "them.wav"]),
  from: SampleIndex,
  to: SampleIndex,
});
export type TrackRange = typeof TrackRange.Type;

/** One take of a call, kept beside its `me.wav` and `them.wav` as `recording.json`. */
export const Recording = Schema.Struct({
  callId: Schema.String,
  boardId: Schema.String,
  title: Schema.String,
  app: CallApp,
  exe: Schema.String,
  targetPid: Schema.Number,
  startedAt: Schema.String,
  /** Null while recording, or after the board quit mid-call until the next launch recovers it. */
  endedAt: Schema.NullOr(Schema.String),
  endReason: Schema.NullOr(
    Schema.Literals(["stopped", "target_exited", "max_duration", "error", "crashed", "app_quit"]),
  ),
  error: Schema.NullOr(Schema.String),
  /** 16 kHz mono s16le WAV files on one clock. */
  tracks: Schema.Array(
    Schema.Struct({ who: Schema.Literals(["me", "them"]), file: Schema.String }),
  ),
  deleteAfter: Schema.String,
});
export type Recording = typeof Recording.Type;
