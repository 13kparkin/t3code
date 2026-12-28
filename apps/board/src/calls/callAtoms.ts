import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { RemoteEnvironmentAuthUndeclaredStatusError } from "@t3tools/client-runtime/rpc";
import { transcribeEnvironmentPcm } from "@t3tools/client-runtime/voice-input";
import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS } from "@t3tools/contracts/speech";
import { EnvironmentRequestInvalidError } from "@t3tools/contracts/environmentHttp";
import * as Schema from "effect/Schema";
import { Atom, AtomRegistry } from "effect/reactivity";

import { splitCalls } from "./splitCalls";
import { callsToTranscribe, recordChoices, type Transcription } from "./recorder";
import { closeScreen, followSnapshot, openScreen, sampleScreen } from "./screenCapture";
import { sameTakes, transcribeTakes } from "./transcribe";
import type { RecorderSnapshot, ScreenSource } from "../connection/engineState";
import { BOARDS_DIR, type CallEvent } from "../domain/board";
import { callNotesPath, transcriptPath } from "../domain/callNotes";
import { PROJECT_DIR, type ProjectCall } from "../domain/projectCalls";
import type { RecordingFile } from "../domain/recording";
import type { ValidBoard } from "../store/boardFiles";
import {
  type CallProject,
  requestCallNotes,
  requestCallRouting,
  routeCall,
  routerNotesAtom,
  routerNotesKey,
} from "./notesRequests";
import { deleteCall, markRecorded, saveCall } from "../state/boardCards";
import { localState } from "../store/localState";
import { boardArtifactsAtom } from "../state/artifacts";
import { boardEngine, newId, projectBoardsAtom } from "../state/boards";
import { environmentProjects } from "../state/projects";
import { errorText, modelInstalled, readSpeechStatus, runSpeech, speechStatusAtom } from "./speech";

/** Undefined in `dev:web`, which has no main process to record with. */
const recorder = window.board?.recorder;
/** The recorder reads idle until main answers a start, so a press waits on this until main's next snapshot. */
let starting = false;

/** Null in `dev:web` and off Windows, where the Calls group offers no Record a call. */
export const recorderAtom = Atom.make((get): RecorderSnapshot | null => {
  if (recorder === undefined) return null;
  // Subscribe before the read so a change between the two is not lost.
  get.addFinalizer(
    recorder.onSnapshot((snapshot) => {
      starting = false;
      followSnapshot(recorder, snapshot);
      get.setSelf(snapshot);
    }),
  );
  get.addFinalizer(recorder.onSample((t) => void sampleScreen(recorder, t)));
  void recorder.snapshot().then((snapshot) => {
    if (snapshot !== null) followSnapshot(recorder, snapshot);
    get.setSelf(snapshot);
  });
  return null;
}).pipe(Atom.keepAlive, Atom.withLabel("call-recorder"));

/** Ticks once a second, only while something reads it. */
export const secondAtom = Atom.make((get): number => {
  const timer = setInterval(() => get.refreshSelf(), 1000);
  get.addFinalizer(() => clearInterval(timer));
  return Date.now();
}).pipe(Atom.withLabel("recorder-second"));

export interface BoardCall extends ProjectCall {
  readonly project: EnvironmentProject;
  /** The board folder that holds the call, or `_project` for a project call. */
  readonly folder: string;
}

/** The calls on every board the sidebar lists, and each project's calls once, without archived ones. */
export const boardCallsAtom = Atom.make((get): ReadonlyArray<BoardCall> =>
  get(environmentProjects.projectsAtom)
    .filter((project) => project.archivedAt == null)
    .flatMap((project) => {
      const boards = get(projectBoardsAtom(project.id));
      if (boards.status !== "ready") return [];
      const projectCalls = boards.project.calls
        .filter((call) => boards.project.cardStates?.[call.id] !== "archived")
        .map((call) => ({ ...call, project, folder: PROJECT_DIR }));
      return [
        ...boards.boards.flatMap((listed) => {
          if (!listed.ok || listed.board.archived) return [];
          return (listed.board.calls ?? [])
            .filter((call) => listed.board.cardStates?.[call.id] !== "archived")
            .map((call) => ({ ...call, project, folder: listed.folder }));
        }),
        ...projectCalls,
      ];
    }),
).pipe(Atom.withLabel("board-calls"));

/** Each call with takes on this PC, to its first take's start. */
const firstTakes = (snapshot: RecorderSnapshot) => {
  const first = new Map<string, string>();
  for (const { callId, startedAt } of snapshot.recordings) {
    const known = first.get(callId);
    if (known === undefined || Date.parse(startedAt) < Date.parse(known)) {
      first.set(callId, startedAt);
    }
  }
  return first;
};

/** `splitCalls` with this PC's recording and takes, which stay unknown until the snapshot loads. */
export const splitHere = <C extends CallEvent>(
  list: ReadonlyArray<C>,
  now: number,
  snapshot: RecorderSnapshot | null,
) =>
  splitCalls(
    list,
    now,
    snapshot === null || snapshot.state.status === "idle" ? null : snapshot.state.callId,
    snapshot === null ? null : firstTakes(snapshot),
  );

/** A failed write still refreshes the boards, which runs the sweep again, so a write is tried once per launch. */
const tried = new Set<string>();
const once = (key: string) => !tried.has(key) && Boolean(tried.add(key));

/** Marks every call this PC holds takes for, and removes finished calls never recorded. */
export const callSweepAtom = Atom.make((get) => {
  const snapshot = get(recorderAtom);
  if (snapshot === null) return;
  const split = splitHere(get(boardCallsAtom), Date.now(), snapshot);
  for (const call of split.mark) {
    if (once(`mark ${call.id}`)) {
      void markRecorded(get.registry, call.project, call.folder, call.id, call.recordedAt);
    }
  }
  // A dev build's seeded projects point at the developer's live checkout, as in projectBoardsAtom.
  for (const call of import.meta.env.DEV ? [] : split.stale) {
    if (once(`remove ${call.id}`)) {
      void deleteCall(get.registry, call.project, call.folder, call.id, call);
    }
  }
}).pipe(Atom.withLabel("call-sweep"));

interface RecordStart {
  readonly project: EnvironmentProject;
  readonly listed: ValidBoard | null;
  readonly report: (failure: string | null) => void;
}

/** What the board asks before it records: the consent notice, the screen picker, or that another call records. */
export const callPromptAtom = Atom.make<
  | ({ readonly kind: "consent"; readonly screen: boolean } & RecordStart)
  /** `start` is null for Pick again during a recording. */
  | { readonly kind: "screen"; readonly start: RecordStart | null }
  | { readonly kind: "busy" }
  | null
>(null).pipe(Atom.keepAlive, Atom.withLabel("call-prompt"));

/** Saves a call that starts now and records it. True once main was asked to start. */
async function startCall(
  registry: AtomRegistry.AtomRegistry,
  { project, listed, report }: RecordStart,
  id: string,
  screen: boolean,
) {
  if (recorder === undefined) return false;
  // v1 records Chrome only, the one app verified on Windows.
  const call: CallEvent = { id, title: "Call", start: new Date().toISOString(), app: "chrome" };
  const failure = await saveCall(registry, project, listed?.folder ?? PROJECT_DIR, call);
  report(failure);
  if (failure !== null) return false;
  recorder.start({
    callId: call.id,
    // Nothing reads it, so a project call names the project.
    boardId: listed?.board.id ?? `project:${project.id}`,
    title: call.title,
    app: call.app,
    ...(screen ? { screen: true } : {}),
  });
  return true;
}

/** Records a new call on `listed`, or for the whole project when null, after its notice and, for the screen, its picker. */
export async function recordNewCall(
  registry: AtomRegistry.AtomRegistry,
  project: EnvironmentProject,
  listed: ValidBoard | null,
  report: (failure: string | null) => void,
  screen = false,
) {
  if (recorder === undefined || starting) return;
  if ((registry.get(recorderAtom)?.state.status ?? "idle") !== "idle") {
    return registry.set(callPromptAtom, { kind: "busy" });
  }
  starting = true;
  let sent = false;
  try {
    const start = { project, listed, report };
    const consent = await localState.read();
    if (!consent.recordingConsent || (screen && !consent.screenConsent)) {
      return registry.set(callPromptAtom, { kind: "consent", screen, ...start });
    }
    if (screen) return registry.set(callPromptAtom, { kind: "screen", start });
    sent = await startCall(registry, start, newId(), false);
  } finally {
    if (!sent) starting = false;
  }
}

/** After the picker: opens the source, then records. Resolves to why it could not, or null. */
export async function recordScreenCall(
  registry: AtomRegistry.AtomRegistry,
  start: RecordStart,
  sourceId: string,
) {
  if (recorder === undefined || starting) return null;
  starting = true;
  let sent = false;
  try {
    const id = newId();
    const failure = await openScreen(recorder, id, sourceId);
    if (failure !== null) return failure;
    sent = await startCall(registry, start, id, true);
    if (!sent) closeScreen();
    return null;
  } finally {
    if (!sent) starting = false;
  }
}

/** Pick again: screenshots resume from another source while the audio records on. */
export async function pickScreenAgain(registry: AtomRegistry.AtomRegistry, sourceId: string) {
  const state = registry.get(recorderAtom)?.state;
  if (recorder === undefined || state?.status !== "recording") return null;
  const failure = await openScreen(recorder, state.callId, sourceId);
  if (failure === null) recorder.screenOn();
  return failure;
}

export const stopScreen = () => {
  recorder?.screenOff("stopped");
  closeScreen();
};

/** The windows and screens main can capture, listed again each time the picker mounts. Null until main answers. */
export const screenSourcesAtom = Atom.make((get): ReadonlyArray<ScreenSource> | null => {
  void (recorder?.screenSources() ?? Promise.resolve([])).then((sources) => get.setSelf(sources));
  return null;
}).pipe(Atom.withLabel("screen-sources"));

/** The Record split button's main press and the arrow's items. Screen items are off, with the reason, where main cannot capture. */
export const recordMenu = (
  registry: AtomRegistry.AtomRegistry,
  project: EnvironmentProject,
  listed: ValidBoard,
  boards: number,
  report: (failure: string | null) => void,
) => {
  const { main, more } = recordChoices(
    boards,
    registry.get(recorderAtom)?.screenUnavailable ?? null,
  );
  const item = (choice: typeof main) => ({
    label: choice.label,
    disabled: choice.disabled !== null,
    hint: choice.disabled ?? undefined,
    onSelect: () =>
      void recordNewCall(registry, project, choice.project ? null : listed, report, choice.screen),
  });
  return { main: item(main), more: more.map(item) };
};

export const acceptConsent = (screen: boolean) =>
  localState.update((state) => ({
    ...state,
    recordingConsent: true,
    screenConsent: state.screenConsent || screen,
  }));

export const stopRecording = () => recorder?.stop();
export const openRecordingFile = (file: RecordingFile) =>
  recorder?.openFile(file) ?? Promise.resolve("missing" as const);
/** Delete audio also takes the call's screenshots, here and in the board folder. */
export const deleteAudio = async (callId: string) => {
  if (recorder === undefined) return false;
  const [audio] = await Promise.all([recorder.deleteAudio(callId), recorder.deleteScreens(callId)]);
  return audio;
};

/** A call's menu items for what this PC keeps of it: its audio, and its screenshots in the board folder. */
export const deleteScreens = (callId: string) =>
  recorder?.deleteScreens(callId) ?? Promise.resolve(false);

export const callFileItems = (snapshot: RecorderSnapshot | null, callId: string) => [
  ...(snapshot?.recordings.some((take) => take.callId === callId) === true
    ? [{ label: "Delete audio", onSelect: () => void deleteAudio(callId) }]
    : []),
  ...(snapshot?.screenCopies.includes(callId) === true
    ? [{ label: "Delete screenshots", onSelect: () => void deleteScreens(callId) }]
    : []),
];

/** Asks main to drop a board call's screenshot copy once its notes.json shows up in the open board's listing. Main checks it parses. */
export const screenNotesAtom = Atom.family((boardKey: string) =>
  Atom.make((get) => {
    const copies = get(recorderAtom)?.screenCopies ?? [];
    // Reads the listing only while there is a copy, so it never starts a listing of its own.
    if (recorder === undefined || copies.length === 0) return;
    const listed = get(boardArtifactsAtom(boardKey)) ?? [];
    for (const callId of copies) {
      if (listed.some((artifact) => artifact.path === callNotesPath(callId))) {
        recorder.settleScreens(callId);
      }
    }
  }).pipe(Atom.withLabel(`screen-notes:${boardKey}`)),
);

/** By call id, on this PC only. */
export const transcriptionsAtom = Atom.make<Readonly<Record<string, Transcription>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("call-transcriptions"),
);

const isInvalidRequest = Schema.is(EnvironmentRequestInvalidError);
const isUndeclaredStatus = Schema.is(RemoteEnvironmentAuthUndeclaredStatusError);

const installIn = (model: string) => `Install ${model} in the board's Settings, Voice.`;

/** The engine's errors in plain words. A missing model comes back as a generic invalid command. */
function failure(cause: unknown, model: string) {
  if (isInvalidRequest(cause) && cause.reason === "invalid_command") {
    return `${installIn(model)} Then press Try again.`;
  }
  if (isInvalidRequest(cause) && cause.reason === "speech_busy") {
    return "Another speech task is running on the engine. Try again when it finishes.";
  }
  if (isUndeclaredStatus(cause) && cause.status === 503) {
    return "The engine stopped. Try again once it is back.";
  }
  return errorText(cause);
}

const ROUTING_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Splits each asked project call's notes into shares once the router's file parses, while the ask is under a day old. */
export const routeCallsAtom = Atom.make((get) => {
  for (const call of get(boardCallsAtom)) {
    if (call.folder !== PROJECT_DIR || call.routing === undefined || call.shares !== undefined) {
      continue;
    }
    if (Date.now() - Date.parse(call.routing.askedAt) > ROUTING_WINDOW_MS) continue;
    const notes = get(routerNotesAtom(routerNotesKey(call.project, call.id)));
    // No in-flight guard: a second run keeps the saved shares and resends the same first shares.
    if (notes?.kind === "ok") {
      void routeCall(get.registry, call.project, call, notes.notes);
      recorder?.settleScreens(call.id);
    }
  }
}).pipe(Atom.withLabel("route-calls"));

/** Runs each call whose takes on this PC have all ended, once, and again when its missing model is installed. */
export const autoTranscribeAtom = Atom.make((get) => {
  const snapshot = get(recorderAtom);
  if (snapshot === null) return;
  const due = callsToTranscribe(
    get(boardCallsAtom),
    snapshot.recordings,
    get(transcriptionsAtom),
    modelInstalled(get(speechStatusAtom)),
  );
  // A run writes the jobs this atom reads, so it starts after the read.
  for (const call of due) {
    queueMicrotask(() => void transcribeCall(get.registry, call.project, call.folder, call.id));
  }
}).pipe(Atom.withLabel("auto-transcribe"));

/** Uses the engine's selected speech model. A failure keeps the audio and shows on the call. */
export async function transcribeCall(
  registry: AtomRegistry.AtomRegistry,
  project: CallProject,
  folder: string,
  callId: string,
) {
  if (recorder === undefined || registry.get(transcriptionsAtom)[callId]?.status === "running") {
    return;
  }
  const set = (job: Transcription | null) =>
    registry.update(transcriptionsAtom, ({ [callId]: _old, ...rest }) =>
      job === null ? rest : { ...rest, [callId]: job },
    );
  const takesOf = () =>
    (registry.get(recorderAtom)?.recordings ?? []).filter((take) => take.callId === callId);
  const takes = takesOf()
    .filter((take) => take.endedAt !== null)
    .toSorted((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  const [first] = takes;
  if (first === undefined) return;
  set({ status: "running", done: 0, total: 0 });
  let model = "a speech model";
  try {
    const status = await readSpeechStatus(registry, project.environmentId);
    if (!status.supported) throw new Error(status.reason);
    model = status.model;
    if (status.state === "missing-model") {
      return set({
        status: "failed",
        message: `${installIn(model)} The board transcribes again once it is installed.`,
        missingModel: true,
      });
    }
    await transcribeTakes({
      takes,
      read: recorder.readTrack,
      transcribe: async (pcm) =>
        (
          await runSpeech(registry, project.environmentId, (prepared) =>
            transcribeEnvironmentPcm(
              prepared,
              pcm,
              DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
              () => true,
            ),
          )
        ).text,
      write: (markdown) =>
        boardEngine(registry, project.environmentId).files.write(
          project.workspaceRoot,
          `${BOARDS_DIR}/${folder}/${transcriptPath(callId)}`,
          markdown,
        ),
      placeScreens: () =>
        recorder.placeScreens({ callId, workspaceRoot: project.workspaceRoot, folder }),
      deleteAudio: async () => sameTakes(takes, takesOf()) && recorder.deleteAudio(callId),
      progress: (done, total) => set({ status: "running", done, total }),
    });
    set({ status: "written" });
    const call = { id: callId, title: first.title };
    void (folder === PROJECT_DIR
      ? requestCallRouting(registry, project, call)
      : requestCallNotes(
          registry,
          project,
          folder,
          call,
          `${project.workspaceRoot}/${BOARDS_DIR}/${folder}/${transcriptPath(callId)}`,
        ));
  } catch (cause) {
    set({ status: "failed", message: failure(cause, model), missingModel: false });
  }
}
