import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { Atom, type AtomRegistry } from "effect/reactivity";

import type { CallEvent, CardState } from "../domain/board";
import { transcriptPath } from "../domain/callNotes";
import { messageOrchestrator } from "../foryou/actions";
import { boardArtifactsAtom, boardArtifactsKey } from "../state/artifacts";
import { deleteCall } from "../state/boardCards";
import { boardEngine, newId, projectBoardsAtom } from "../state/boards";
import type { ValidBoard } from "../store/boardFiles";
import type { PopMenuItem } from "../ui/MenuList";
import { boardCallsAtom, deleteAudio, recorderAtom, transcriptionsAtom } from "./callAtoms";
import {
  cancelMove,
  isLeaving,
  moveBlocker,
  moveCall,
  type MovePorts,
  resumeMoves,
} from "./moveCall";
import { callNotesRequestsAtom, notesRequestKey } from "./notesRequests";
import { errorText } from "./speech";

type MoveProject = Pick<EnvironmentProject, "id" | "environmentId" | "workspaceRoot">;

/** Undefined in `dev:web`, which has no main process to move files with. */
const moveCallFiles = window.board?.moveCallFiles;

/** One move run per project at a time, so two runs never race on the same files. */
const running = new Set<string>();

async function runMove(
  registry: AtomRegistry.AtomRegistry,
  project: MoveProject,
  work: (ports: MovePorts) => Promise<string | null>,
): Promise<string | null> {
  if (moveCallFiles === undefined) return null;
  if (running.has(project.id)) {
    return "Another move is running in this project. Try again when it ends.";
  }
  running.add(project.id);
  try {
    return await work({
      files: boardEngine(registry, project.environmentId).files,
      cwd: project.workspaceRoot,
      moveFiles: moveCallFiles,
      send: (threadId, text, commandId) =>
        messageOrchestrator(
          registry,
          project.environmentId,
          threadId,
          async () => text,
          undefined,
          [],
          commandId,
        ),
      newId,
    });
  } catch (cause) {
    return errorText(cause);
  } finally {
    running.delete(project.id);
    registry.refresh(projectBoardsAtom(project.id));
  }
}

const finishMoves = (registry: AtomRegistry.AtomRegistry, project: MoveProject) =>
  runMove(registry, project, async (ports) => (await resumeMoves(ports))[0] ?? null);

const resumed = new Set<string>();

/** Finishes each unfinished move it sees once per launch. Skipped in a dev build, whose seeded projects point at the developer's live checkout. */
export const resumeMovesAtom = Atom.make((get) => {
  if (import.meta.env.DEV) return;
  for (const call of get(boardCallsAtom)) {
    if (call.move === undefined || resumed.has(call.move.id)) continue;
    resumed.add(call.move.id);
    void finishMoves(get.registry, call.project);
  }
}).pipe(Atom.withLabel("resume-call-moves"));

/**
 * The move items of a board call's menu: **Move to board…**, plus **Finish move** while a move is
 * unfinished. On the source copy of a moving call they are **Finish move**, **Cancel move** and **Delete**, which
 * replace the rest of the menu because an edit there would be lost. **Move to board…** opens a
 * second menu of the project's other boards through `open`.
 */
export function moveItems(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly project: MoveProject;
  readonly listed: ValidBoard;
  readonly boards: ReadonlyArray<ValidBoard>;
  readonly call: CallEvent;
  readonly open: (items: ReadonlyArray<PopMenuItem>) => void;
  readonly report: (failure: string | null) => void;
}): ReadonlyArray<PopMenuItem> {
  const { registry, project, listed, call, report } = input;
  const others = input.boards.filter((board) => board.folder !== listed.folder);
  // A project call is on every board already, so it has no board to move from.
  const own = listed.board.calls?.some((entry) => entry.id === call.id) === true;
  if (!own) return [];
  const nameOf = (board: ValidBoard) =>
    input.boards.some((other) => other !== board && other.board.name === board.board.name)
      ? `${board.board.name} (${board.folder})`
      : board.board.name;
  const leaving = isLeaving(call, listed.folder);
  const to = input.boards.find((board) => board.folder === call.move?.to);
  const finish =
    call.move === undefined || moveCallFiles === undefined
      ? []
      : [
          {
            label: "Finish move",
            hint: leaving
              ? `Moving to ${to === undefined ? call.move.to : nameOf(to)}`
              : "Sending notes",
            onSelect: () => void finishMoves(registry, project).then(report),
          },
        ];
  if (leaving) {
    const move = call.move;
    return [
      ...finish,
      ...(move === undefined || moveCallFiles === undefined
        ? []
        : [
            {
              label: "Cancel move",
              onSelect: () =>
                void runMove(registry, project, (ports) => cancelMove(ports, move, call.id)).then(
                  report,
                ),
            },
          ]),
      {
        label: "Delete",
        onSelect: () => void deleteCall(registry, project, listed.folder, call.id).then(report),
      },
    ];
  }
  if (moveCallFiles === undefined || others.length === 0) return finish;
  const recorder = registry.get(recorderAtom);
  const listing = registry.get(boardArtifactsAtom(boardArtifactsKey(project.id, listed.folder)));
  const blocker =
    call.move !== undefined
      ? "Moving"
      : moveBlocker(call, {
          recorder,
          job: registry.get(transcriptionsAtom)[call.id],
          notesSending:
            registry.get(callNotesRequestsAtom)[notesRequestKey(listed.folder, call.id)]?.status ===
            "sending",
          // Unlisted yet: the move checks the files itself before it starts.
          hasTranscript:
            listing === null || listing.some((file) => file.path === transcriptPath(call.id)),
        });
  const hasTakes = (recorder?.recordings ?? []).some((take) => take.callId === call.id);
  return [
    {
      label: "Move to board…",
      ...(blocker === null ? {} : { hint: blocker }),
      disabled: blocker !== null,
      onSelect: () =>
        input.open(
          others.map((board) => ({
            label: nameOf(board),
            ...(board.board.orchestratorThreadId === null ? { hint: "No orchestrator" } : {}),
            onSelect: () =>
              void runMove(registry, project, (ports) =>
                moveCall(ports, {
                  from: listed.folder,
                  callId: call.id,
                  to: board.folder,
                  hasTakes,
                }),
              ).then(report),
          })),
        ),
    },
    ...finish,
  ];
}

export function callMenuItems(
  input: Parameters<typeof moveItems>[0] & {
    /** The board folder, or `_project`, that holds the call's record. */
    readonly folder: string;
    readonly done: boolean;
    readonly saveCard: (key: string, state: CardState | null) => void;
    readonly edit: (call: CallEvent) => void;
  },
): ReadonlyArray<PopMenuItem> {
  const { registry, project, call, saveCard } = input;
  const moves = moveItems(input);
  if (isLeaving(call, input.folder)) return moves;
  const hasTakes = registry.get(recorderAtom)?.recordings.some((take) => take.callId === call.id);
  return [
    { label: "Edit", onSelect: () => input.edit(call) },
    input.done
      ? { label: "Move out of Done", onSelect: () => saveCard(call.id, null) }
      : { label: "Move to Done", onSelect: () => saveCard(call.id, "done") },
    { label: "Archive", onSelect: () => saveCard(call.id, "archived") },
    ...moves,
    {
      label: "Delete",
      onSelect: () => void deleteCall(registry, project, input.folder, call.id).then(input.report),
    },
    ...(hasTakes === true
      ? [{ label: "Delete audio", onSelect: () => void deleteAudio(call.id) }]
      : []),
  ];
}
