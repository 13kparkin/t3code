import { useAtomValue } from "@effect/atom-react";
import {
  assetUrlStateFromResult,
  type AssetUrlState,
  createAssetEnvironmentAtoms,
  EMPTY_ASSET_URL_ATOM,
} from "@t3tools/client-runtime/state/assets";
import {
  createEnvironmentRpcCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId, ProjectReadFileError, ThreadId, WS_METHODS } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import {
  type CiLocal,
  localCiState,
  parseCiLocal,
  parseSmoke,
  SMOKE_FILE,
  smokeState,
} from "../domain/readiness";
import { parseQuality, QUALITY_FILE } from "../domain/quality";
import {
  type Artifact,
  type ArtifactContents,
  contentsOf,
  listArtifacts,
  type NoteContents,
  readNote,
} from "../store/artifacts";
import { failureText } from "../settings/failureText";
import { boardEngine } from "./boards";
import { engineConnectionAtom, engineEnvironmentIdAtom, environmentProjects } from "./projects";
import { environmentSession } from "./server";

const readFile = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "board:artifact:read-file",
  tag: WS_METHODS.projectsReadFile,
});
const assetEnvironment = createAssetEnvironmentAtoms(connectionAtomRuntime);

const isReadFileError = Schema.is(ProjectReadFileError);
const decodeContentsKey = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.String])),
);
const decodeCiLocalKey = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Tuple([Schema.String, Schema.String, Schema.String, Schema.NullOr(Schema.String)]),
  ),
);
const decodeBoardKey = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])),
);

/** The pause between one listing finishing and the next starting, which bounds how late a new file shows. */
const ARTIFACT_POLL_MS = 1_000;
/** How often a ticket's `ci-local.txt` is read again, since a new run rewrites it in place. */
const CI_LOCAL_POLL_MS = 5_000;
/** How often a met `smoke.txt`, or a `quality.txt` that ran, is read again, since a re-run rewrites it in place. */
const SMOKE_MET_POLL_MS = 30_000;

export const NO_ARTIFACTS: ReadonlyArray<Artifact> = [];
/** Stands in for `boardArtifactsAtom` where no listing is wanted. */
export const NO_ARTIFACTS_ATOM = Atom.make<ReadonlyArray<Artifact> | null>(null).pipe(
  Atom.withLabel("board-artifacts:none"),
);

const sameList = (left: ReadonlyArray<Artifact>, right: ReadonlyArray<Artifact>) =>
  left.length === right.length &&
  left.every((a, index) => a.absolutePath === right[index]?.absolutePath);

/**
 * The artifacts of one board, keyed by `[projectId, folder]` as JSON. The agents
 * write them with their own tools, so the app lists them again every moment while a board shows them.
 * The value is null until the first listing answers.
 */
export const boardArtifactsAtom = Atom.family((key: string) =>
  Atom.make<ReadonlyArray<Artifact> | null>((get) => {
    const [projectId, folder] = decodeBoardKey(key);
    const environmentId = get.once(engineEnvironmentIdAtom);
    const project = get
      .once(environmentProjects.projectsAtom)
      .find((entry) => entry.id === projectId);
    if (
      get(engineConnectionAtom).state.phase === "connected" &&
      environmentId !== null &&
      project !== undefined
    ) {
      const { files } = boardEngine(get.registry, environmentId);
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const refresh = async () => {
        const started = performance.now();
        try {
          const next = await listArtifacts(files, {
            workspaceRoot: project.workspaceRoot,
            folder,
          });
          performance.mark("board:artifacts-listed", {
            detail: { files: next.length, ms: performance.now() - started },
          });
          const before = Option.getOrNull(get.self<ReadonlyArray<Artifact> | null>()) ?? null;
          if (!stopped && (before === null || !sameList(before, next))) get.setSelf(next);
        } catch {
          // The last list stays up until the next listing answers.
        }
        if (!stopped) timer = setTimeout(() => void refresh(), ARTIFACT_POLL_MS);
      };
      void refresh();
      get.addFinalizer(() => {
        stopped = true;
        clearTimeout(timer);
      });
    }
    return Option.getOrElse(get.self<ReadonlyArray<Artifact> | null>(), () => null);
  }).pipe(Atom.withLabel(`board-artifacts:${key}`)),
);

export const boardArtifactsKey = (projectId: string, folder: string) =>
  JSON.stringify([projectId, folder]);

/** One artifact's text, or why the viewer cannot show it as text. */
export async function readArtifact(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  cwd: string,
  path: string,
): Promise<ArtifactContents> {
  const result = await runAtomCommand(
    registry,
    readFile,
    { environmentId, input: { cwd, relativePath: path, allowMissing: true } },
    { reportFailure: false },
  );
  if (result._tag === "Success") {
    return contentsOf(result.value);
  }
  const failure = squashAtomCommandFailure(result);
  if (isReadFileError(failure) && failure.failure === "binary_file") return { kind: "binary" };
  throw new Error(failureText(result));
}

/**
 * The signed URL of a file on the engine's host. The engine serves an absolute path whatever
 * thread names it, so `threadId` only has to be one the schema accepts. Without `download` it
 * serves only what a browser shows, such as images and PDFs.
 */
export function useMediaFileUrl(
  environmentId: EnvironmentId,
  threadId: string,
  absolutePath: string | null,
  download = false,
): AssetUrlState {
  const result = useAtomValue(
    absolutePath === null
      ? EMPTY_ASSET_URL_ATOM
      : assetEnvironment.createUrl({
          environmentId,
          input: {
            resource: {
              _tag: "media-file",
              threadId: ThreadId.make(threadId),
              path: absolutePath,
              ...(download ? { disposition: "attachment" } : {}),
            },
          },
        }),
  );
  const connection = useAtomValue(environmentSession.preparedConnectionValueAtom(environmentId));
  return assetUrlStateFromResult(
    result,
    connection._tag === "Some" ? connection.value.httpBaseUrl : null,
  );
}

export type LoadedArtifact =
  | { readonly status: "loading" }
  | { readonly status: "failed"; readonly message: string }
  | { readonly status: "done"; readonly contents: ArtifactContents };

const LOADING: LoadedArtifact = { status: "loading" };

/** The text of one artifact, keyed by `[environmentId, cwd, absolutePath]` as JSON. It reads when the viewer opens the file. */
export const artifactContentsAtom = Atom.family((key: string) =>
  Atom.make<LoadedArtifact>((get) => {
    const [environmentId, cwd, absolutePath] = decodeContentsKey(key);
    readArtifact(get.registry, EnvironmentId.make(environmentId), cwd, absolutePath)
      .then(
        (contents): LoadedArtifact => ({ status: "done", contents }),
        (error): LoadedArtifact => ({
          status: "failed",
          message: error instanceof Error ? error.message : String(error),
        }),
      )
      .then((result) => get.setSelf(result));
    return Option.getOrElse(get.self<LoadedArtifact>(), () => LOADING);
  }).pipe(Atom.withLabel(`artifact-contents:${key}`)),
);

export const artifactContentsKey = (
  environmentId: EnvironmentId,
  cwd: string,
  absolutePath: string,
) => JSON.stringify([environmentId, cwd, absolutePath]);

function ciLocalOf(contents: ArtifactContents): CiLocal | null {
  if (contents.kind === "missing") return null;
  if (contents.kind === "binary") return { kind: "unreadable", reason: "ci-local.txt is not text" };
  // A cut file can lose the exit line of a failing step, so it never counts as a run.
  return contents.truncated
    ? { kind: "unreadable", reason: "ci-local.txt is past the engine's read limit" }
    : parseCiLocal(contents.contents);
}

/**
 * A ticket's `ci-local.txt` judged against a pull request head, keyed by `ciLocalKey`. It reads
 * the file again on a timer until the run meets that head, and a new head is a new key. It is
 * undefined until the first read answers, and null when the file is gone.
 */
export const ciLocalAtom = Atom.family((key: string) =>
  Atom.make<CiLocal | null | undefined>((get) => {
    const [environmentId, cwd, path, head] = decodeCiLocalKey(key);
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const next = await readArtifact(get.registry, EnvironmentId.make(environmentId), cwd, path)
        .then(ciLocalOf)
        .catch((error): CiLocal => ({
          kind: "unreadable",
          reason: `ci-local.txt could not be read: ${error instanceof Error ? error.message : String(error)}`,
        }));
      const before = Option.getOrUndefined(get.self<CiLocal | null | undefined>());
      if (!stopped && (before === undefined || JSON.stringify(next) !== JSON.stringify(before))) {
        get.setSelf(next);
      }
      if (!stopped && localCiState(next, head) !== null) {
        timer = setTimeout(() => void read(), CI_LOCAL_POLL_MS);
      }
    };
    void read();
    get.addFinalizer(() => {
      stopped = true;
      clearTimeout(timer);
    });
    return Option.getOrElse(get.self<CiLocal | null | undefined>(), () => undefined);
  }).pipe(Atom.withLabel(`board-ci-local:${key}`)),
);

export const ciLocalKey = (
  environmentId: EnvironmentId,
  cwd: string,
  path: string,
  head: string | null,
) => JSON.stringify([environmentId, cwd, path, head]);

type Unreadable = { readonly kind: "unreadable"; readonly reason: string };

/**
 * An evidence file that a re-run rewrites in place, keyed by `artifactContentsKey`. It reads the
 * file again on a timer until the card is closed, slower once `settled` holds. It is undefined
 * until the first read answers, and null when the file is gone.
 */
const evidenceFileAtom = <T extends { readonly kind: string }>(
  name: string,
  parse: (text: string) => T,
  settled: (value: T | Unreadable | null) => boolean,
) =>
  Atom.family((key: string) =>
    Atom.make<T | Unreadable | null | undefined>((get) => {
      const [environmentId, cwd, path] = decodeContentsKey(key);
      const valueOf = (contents: ArtifactContents): T | Unreadable | null => {
        if (contents.kind === "missing") return null;
        if (contents.kind === "binary")
          return { kind: "unreadable", reason: `${name} is not text` };
        // A cut file can lose the lines the gate reads, so it never counts as read.
        return contents.truncated
          ? { kind: "unreadable", reason: `${name} is past the engine's read limit` }
          : parse(contents.contents);
      };
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const read = async () => {
        const next = await readArtifact(get.registry, EnvironmentId.make(environmentId), cwd, path)
          .then(valueOf)
          .catch((error): Unreadable => ({
            kind: "unreadable",
            reason: `${name} could not be read: ${error instanceof Error ? error.message : String(error)}`,
          }));
        const before = Option.getOrUndefined(get.self<T | Unreadable | null | undefined>());
        if (!stopped && (before === undefined || JSON.stringify(next) !== JSON.stringify(before))) {
          get.setSelf(next);
        }
        if (!stopped) {
          timer = setTimeout(
            () => void read(),
            settled(next) ? SMOKE_MET_POLL_MS : CI_LOCAL_POLL_MS,
          );
        }
      };
      void read();
      get.addFinalizer(() => {
        stopped = true;
        clearTimeout(timer);
      });
      return Option.getOrElse(get.self<T | Unreadable | null | undefined>(), () => undefined);
    }).pipe(Atom.withLabel(`board-evidence:${key}`)),
  );

/** A ticket's `smoke.txt`, which a verifier writes in place. */
export const smokeAtom = evidenceFileAtom(
  SMOKE_FILE,
  parseSmoke,
  (smoke) => smokeState(smoke) === null,
);

/** A ticket's `quality.txt`, which each local CI run rewrites. */
export const qualityAtom = evidenceFileAtom(
  QUALITY_FILE,
  parseQuality,
  (quality) => quality?.kind === "run",
);

const NOTE_LOADING: NoteContents = { kind: "loading" };

/**
 * A file note's body, keyed by `artifactContentsKey` with the board folder and the note's path. It reads the file again on a timer while the note
 * shows, and keeps the last good text when a read fails.
 */
export const boardNoteAtom = Atom.family((key: string) =>
  Atom.make<NoteContents>((get) => {
    const [environmentId, boardDir, path] = decodeContentsKey(key);
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const before = Option.getOrElse(get.self<NoteContents>(), () => NOTE_LOADING);
      const next = await readNote(
        (cwd, relativePath) =>
          readArtifact(get.registry, EnvironmentId.make(environmentId), cwd, relativePath),
        boardDir,
        path,
      ).catch((error): NoteContents =>
        before.kind === "text"
          ? before
          : { kind: "unreadable", reason: error instanceof Error ? error.message : String(error) },
      );
      if (!stopped && JSON.stringify(next) !== JSON.stringify(before)) get.setSelf(next);
      if (!stopped) timer = setTimeout(() => void read(), CI_LOCAL_POLL_MS);
    };
    void read();
    get.addFinalizer(() => {
      stopped = true;
      clearTimeout(timer);
    });
    return Option.getOrElse(get.self<NoteContents>(), () => NOTE_LOADING);
  }).pipe(Atom.withLabel(`board-note:${key}`)),
);
