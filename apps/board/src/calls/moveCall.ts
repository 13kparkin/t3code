import type { RecorderSnapshot } from "../connection/engineState";
import {
  BOARDS_DIR,
  type CallEvent,
  type CallMove,
  type MoveAnswer,
  type MoveFilesInput,
} from "../domain/board";
import { callMovedMessage, callNotesMessage, callNotesPath } from "../domain/callNotes";
import {
  clearCallMove,
  copyMovedCall,
  dropMovedCall,
  isLiveBoard,
  listBoards,
  markCallMove,
  type ProjectFiles,
  readBoard,
} from "../store/boardFiles";
import type { Transcription } from "./recorder";

export interface MovePorts {
  readonly files: ProjectFiles;
  readonly cwd: string;
  readonly moveFiles: (input: MoveFilesInput) => Promise<MoveAnswer>;
  /** Sends one orchestrator message under a fixed command id, which the engine runs once. Resolves to the failure text, or null. */
  readonly send: (threadId: string, text: string, commandId: string) => Promise<string | null>;
  readonly newId: () => string;
}

/** The copy a move is leaving, which nothing may change until the move ends. */
export const isLeaving = (call: CallEvent, folder: string) => call.move?.from === folder;

const NO_AUDIO = "Its audio is on another PC, or its transcript isn't written yet.";

/** Why a call with no unfinished move can't move from this PC now, as the menu's hint, or null. */
export function moveBlocker(
  call: CallEvent,
  here: {
    readonly recorder: RecorderSnapshot | null;
    readonly job: Transcription | undefined;
    readonly notesSending: boolean;
    readonly hasTranscript: boolean;
  },
): string | null {
  const state = here.recorder?.state;
  if (state !== undefined && state.status !== "idle" && state.callId === call.id) {
    return "Recording";
  }
  const takes = (here.recorder?.recordings ?? []).filter((take) => take.callId === call.id);
  if (
    here.job?.status === "running" ||
    takes.some((take) => take.endedAt === null) ||
    (takes.length > 0 && here.job === undefined)
  ) {
    return "Transcribing";
  }
  if (here.notesSending) return "Sending notes";
  if (call.recordedAt === undefined) return "Not recorded";
  if (takes.length === 0 && !here.hasTranscript) return "No audio or transcript here";
  return null;
}

const callDir = (folder: string, id: string) => `${BOARDS_DIR}/${folder}/artifacts/calls/${id}`;

const hasFile = async (ports: MovePorts, folder: string, id: string, name: string) =>
  ((await ports.files.list(ports.cwd, callDir(folder, id))) ?? []).some(
    (entry) => entry.path === `${callDir(folder, id)}/${name}`,
  );

/**
 * Each step reads what is on disk and does only what is left, so a run after a crash anywhere
 * reaches the same end. The source copy's `move` is the record that a move is unfinished.
 * `started` is a run that set the mark itself; only it gives up on a refusal, because another PC
 * that can't see the files must not cancel a half-done move.
 */
async function finishMove(ports: MovePorts, move: CallMove, id: string, started: boolean) {
  const { files, cwd } = ports;
  const source = await readBoard(files, cwd, move.from);
  if (source.calls?.some((call) => call.id === id && call.move?.id === move.id) === true) {
    const answer = await ports.moveFiles({
      root: cwd,
      from: move.from,
      to: move.to,
      callId: id,
      moveId: move.id,
      fromBoardId: source.id,
    });
    if (answer !== "moved") {
      if (started) await clearCallMove(files, cwd, move.from, id);
      return `The call could not move: ${answer}.`;
    }
    // The main process's shell may not see the engine's files, as with an engine set by URL.
    if (await hasFile(ports, move.from, id, "transcript.md")) {
      return `The engine still sees the transcript on ${source.name}, so the call stays there.`;
    }
    await copyMovedCall(files, cwd, move, id);
    await dropMovedCall(files, cwd, move.from, id);
  }
  const target = await readBoard(files, cwd, move.to);
  const call = target.calls?.find((entry) => entry.id === id && entry.move?.id === move.id);
  if (call === undefined) return null;
  if (await hasFile(ports, move.to, id, "transcript.md")) {
    const dir = `${cwd}/${callDir(move.to, id)}`;
    const taken = `notes.moved-${move.id}.json`;
    const sends: Array<[string | null, string, string]> = [
      [
        target.orchestratorThreadId,
        "notes",
        callNotesMessage({
          callId: id,
          title: call.title,
          transcript: `${dir}/transcript.md`,
          notes: `${cwd}/${BOARDS_DIR}/${move.to}/${callNotesPath(id)}`,
        }),
      ],
      [
        source.orchestratorThreadId,
        "left",
        callMovedMessage({
          callId: id,
          title: call.title,
          to: { folder: move.to, name: target.name },
          notesTaken: (await hasFile(ports, move.to, id, taken)) ? `${dir}/${taken}` : null,
        }),
      ],
    ];
    // The target goes first, so a source orchestrator that can't be reached never holds up its notes.
    // A board with no orchestrator is told nothing; the target's Write call notes sends later.
    for (const [thread, kind, text] of sends) {
      if (thread === null) continue;
      const failure = await ports.send(thread, text, `board-move:${move.id}:${kind}:${thread}`);
      if (failure !== null) return failure;
    }
  }
  await clearCallMove(files, cwd, move.to, id);
  return null;
}

/** Takes the mark off a move whose files never left the source. Resolves to why it can't, or null. */
export async function cancelMove(ports: MovePorts, move: CallMove, id: string) {
  const target = await readBoard(ports.files, ports.cwd, move.to);
  if (
    target.calls?.some((call) => call.id === id) === true ||
    (await hasFile(ports, move.to, id, "transcript.md"))
  ) {
    return `The call is on ${target.name} already. Press Finish move.`;
  }
  // A folder move that stopped after setting the notes aside leaves them under their moved name.
  const dir = callDir(move.from, id);
  const aside = await ports.files.read(ports.cwd, `${dir}/notes.moved-${move.id}.json`);
  if (aside !== null && !(await hasFile(ports, move.from, id, "notes.json"))) {
    await ports.files.write(ports.cwd, `${dir}/notes.json`, aside);
  }
  await clearCallMove(ports.files, ports.cwd, move.from, id);
  return null;
}

/** Moves a call between two boards of one project. Resolves to the reason it did not finish, or null. */
export async function moveCall(
  ports: MovePorts,
  input: {
    readonly from: string;
    readonly callId: string;
    readonly to: string;
    readonly hasTakes: boolean;
  },
) {
  const { from, callId, to } = input;
  if (!input.hasTakes && !(await hasFile(ports, from, callId, "transcript.md"))) return NO_AUDIO;
  const fresh: CallMove = { id: ports.newId(), from, to };
  const call = await markCallMove(ports.files, ports.cwd, fresh, callId);
  if (call?.move === undefined) return "The call is no longer on this board.";
  return finishMove(ports, call.move, callId, call.move.id === fresh.id);
}

/**
 * Finishes every unfinished move in the project, once each. Resolves to the failures. An `automatic`
 * run skips a move that would save over a repaired board.
 */
export async function resumeMoves(ports: MovePorts, automatic = false) {
  const moves = new Map<string, [CallMove, string]>();
  const repaired = new Set<string>();
  for (const listed of await listBoards(ports.files, ports.cwd, false)) {
    if (listed.ok && (listed.warnings?.length ?? 0) > 0) repaired.add(listed.folder);
    if (!isLiveBoard(listed)) continue;
    for (const call of listed.board.calls ?? []) {
      if (call.move !== undefined) moves.set(call.move.id, [call.move, call.id]);
    }
  }
  const failures: string[] = [];
  for (const [move, id] of moves.values()) {
    if (automatic && (repaired.has(move.from) || repaired.has(move.to))) continue;
    const failure = await finishMove(ports, move, id, false);
    if (failure !== null) failures.push(failure);
  }
  return failures;
}
