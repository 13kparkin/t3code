import { useAtomValue } from "@effect/atom-react";
import { projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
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
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProjectReadFileError } from "@t3tools/contracts/project";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { fileBoxesAtom } from "../board/boardUi";
import { ticketChoiceAtom } from "../browser/panel";
import { engineBridge } from "../connection/bridge";
import { connectionAtomRuntime } from "../connection/runtime";
import { inBatches } from "../domain/batches";
import {
  type CiLocal,
  localCiState,
  parseCiLocal,
  parseReviewEvidence,
  parseSmoke,
  type ReviewEvidence,
  reviewEvidenceFileInfo,
  SMOKE_FILE,
  smokeState,
} from "../domain/readiness";
import { type FilesRoot, locate } from "../files/target";
import { BLIND_FILE, parseBlind, parseQuality, QUALITY_FILE } from "../domain/quality";
import {
  type Artifact,
  type ArtifactContents,
  contentsOf,
  type NoteContents,
  readNote,
} from "../store/artifacts";
import { failureText } from "../settings/failureText";
import { type BoardListing, type FoldersOnScreen, watchArtifacts } from "./artifactSource";
import { boardEngine, boardProjectAtom, projectBoardsAtom } from "./boards";
import { boardVisibleAtom } from "./boardVisible";
import { engineConnectionAtom } from "./projects";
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

/** How often a ticket's `ci-local.txt` is read again, since a new run rewrites it in place. */
const CI_LOCAL_POLL_MS = 5_000;
const SETTLED_POLL_MS = 30_000;

export const NO_ARTIFACTS: ReadonlyArray<Artifact> = [];
/** Stands in for `boardArtifactsAtom` where no listing is wanted. */
export const NO_ARTIFACTS_ATOM = Atom.make<BoardListing | null>(null).pipe(
  Atom.withLabel("board-artifacts:none"),
);

/**
 * The folders the user has open on a board, keyed as `boardArtifactsAtom`: the chosen ticket's, and
 * the files sections'. It is JSON, so a re-read with the same folders notifies nobody.
 */
const foldersOnScreenAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const [projectId, folder] = decodeBoardKey(key);
    const boards = get(projectBoardsAtom(projectId));
    const listed =
      boards.status === "ready"
        ? boards.boards.find((entry) => entry.ok && entry.folder === folder)
        : undefined;
    const ticketKey = get(ticketChoiceAtom)?.ticketKey ?? null;
    const boxes = listed?.ok === true ? (get(fileBoxesAtom)[listed.board.id] ?? {}) : {};
    const folders: FoldersOnScreen = {
      deep: ticketKey === null ? [] : [`artifacts/${ticketKey}`, `review/${ticketKey}`],
      shallow: Object.entries(boxes).flatMap(([box, { open }]) =>
        open === true && box.startsWith("dir:") ? [box.slice("dir:".length)] : [],
      ),
    };
    return JSON.stringify(folders);
  }).pipe(Atom.withLabel(`board-folders-on-screen:${key}`)),
);
const decodeFolders = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ deep: Schema.Array(Schema.String), shallow: Schema.Array(Schema.String) }),
  ),
);

/**
 * The artifacts of one board, keyed by `[projectId, folder]` as JSON. The agents write them with
 * their own tools, so the app lists them again every few seconds while the board is on screen. The
 * value is null until the first listing answers.
 */
export const boardArtifactsAtom = Atom.family((key: string) =>
  Atom.make<BoardListing | null>((get) => {
    const [projectId, folder] = decodeBoardKey(key);
    const project = get(boardProjectAtom(projectId));
    const held = Option.getOrNull(get.self<BoardListing | null>());
    if (get(engineConnectionAtom).state.phase === "connected" && project !== undefined) {
      const { registry } = get;
      const { workspaceRoot } = project;
      const stop = new AbortController();
      const { wake, foldersChanged } = watchArtifacts({
        target: { workspaceRoot, folder },
        files: boardEngine(registry, project.environmentId).files,
        listOnHost: (token) => engineBridge.listArtifacts({ root: workspaceRoot, folder, token }),
        onScreen: () => decodeFolders(registry.get(foldersOnScreenAtom(key))),
        active: () => registry.get(boardVisibleAtom),
        held,
        publish: (listing) => get.setSelf(listing),
        signal: stop.signal,
      });
      get.addFinalizer(registry.subscribe(foldersOnScreenAtom(key), foldersChanged));
      get.addFinalizer(registry.subscribe(boardVisibleAtom, wake));
      get.addFinalizer(() => stop.abort());
    }
    return held;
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
    { environmentId, input: { cwd, relativePath: projectPanelPath(path), allowMissing: true } },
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
          timer = setTimeout(() => void read(), settled(next) ? SETTLED_POLL_MS : CI_LOCAL_POLL_MS);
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

export const smokeAtom = evidenceFileAtom(
  SMOKE_FILE,
  parseSmoke,
  (smoke) => smokeState(smoke) === null,
);

export const qualityAtom = evidenceFileAtom(
  QUALITY_FILE,
  parseQuality,
  (quality) => quality?.kind === "run",
);

export const blindAtom = evidenceFileAtom(
  BLIND_FILE,
  parseBlind,
  (blind) => blind?.kind === "read",
);

export interface ReviewEvidenceEntry {
  readonly path: string;
  readonly lane: string;
  readonly round: number;
}

/**
 * Resolves board-relative `review-<lane>-r<n>.md` artifacts to project-relative read paths while
 * preserving the parsed lane and round from the board-relative path.
 */
export function locateReviewEvidenceEntries(
  artifacts: ReadonlyArray<Pick<Artifact, "path" | "absolutePath">>,
  roots: ReadonlyArray<FilesRoot>,
): { readonly cwd: string; readonly entries: ReadonlyArray<ReviewEvidenceEntry> } | null {
  let cwd: string | null = null;
  const entries: ReviewEvidenceEntry[] = [];
  for (const artifact of artifacts) {
    const info = reviewEvidenceFileInfo(artifact.path);
    if (info === null) continue;
    const at = locate(roots, artifact.absolutePath);
    if (at === null) continue;
    cwd ??= at.root.cwd;
    entries.push({ path: at.path, lane: info.lane, round: info.round });
  }
  return cwd === null ? null : { cwd, entries };
}

const ReviewEntry = Schema.Struct({
  path: Schema.String,
  lane: Schema.String,
  round: Schema.Number,
});

const decodeReviewKey = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.Array(ReviewEntry)])),
);

export const reviewEvidenceKey = (
  environmentId: EnvironmentId,
  cwd: string,
  entries: ReadonlyArray<ReviewEvidenceEntry>,
) =>
  JSON.stringify([
    environmentId,
    cwd,
    [...entries].toSorted((a, b) => a.path.localeCompare(b.path)),
  ]);

/** Batches and caches `review-<lane>-r<n>.md` reads for a supervised ticket. */
export const reviewEvidenceAtom = Atom.family((key: string) =>
  Atom.make<ReadonlyArray<ReviewEvidence> | undefined>((get) => {
    const [environmentId, cwd, entries] = decodeReviewKey(key);
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const next = await inBatches(
        entries,
        6,
        async ({ path, lane, round }): Promise<ReviewEvidence> => {
          try {
            const contents = await readArtifact(
              get.registry,
              EnvironmentId.make(environmentId),
              cwd,
              path,
            );
            if (contents.kind === "missing") {
              return { kind: "unreadable", lane, reason: `review-${lane} is missing` };
            }
            if (contents.kind === "binary") {
              return { kind: "unreadable", lane, reason: `review-${lane} is not text` };
            }
            if (contents.truncated) {
              return {
                kind: "unreadable",
                lane,
                reason: `review-${lane} is too large to verify (truncated)`,
              };
            }
            return parseReviewEvidence(lane, contents.contents, round);
          } catch (error) {
            return {
              kind: "unreadable",
              lane,
              reason: `review-${lane} could not be read: ${error instanceof Error ? error.message : String(error)}`,
            };
          }
        },
      );
      const before = Option.getOrUndefined(get.self<ReadonlyArray<ReviewEvidence> | undefined>());
      if (!stopped && (before === undefined || JSON.stringify(next) !== JSON.stringify(before))) {
        get.setSelf(next);
      }
      if (!stopped) {
        const settled = next.every((entry) => entry.kind === "read");
        timer = setTimeout(() => void read(), settled ? SETTLED_POLL_MS : CI_LOCAL_POLL_MS);
      }
    };
    void read();
    get.addFinalizer(() => {
      stopped = true;
      clearTimeout(timer);
    });
    return Option.getOrElse(get.self<ReadonlyArray<ReviewEvidence> | undefined>(), () => undefined);
  }).pipe(Atom.withLabel(`board-review-evidence:${key}`)),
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
