import { isNotePath } from "../domain/additions";
import type { ArtifactIndex, ArtifactRef } from "../domain/artifact";
import { inBatches } from "../domain/batches";
import { BOARDS_DIR } from "../domain/board";
import type { ProjectFiles } from "./boardFiles";

export interface Artifact extends ArtifactRef {
  /** Where the file is on the engine's host, which the engine reads and serves it from. */
  readonly absolutePath: string;
}

/** What a read of one artifact came back with. */
export type ArtifactContents =
  | {
      readonly kind: "text";
      readonly contents: string;
      readonly byteLength: number;
      /** The engine cut the text at its read limit, so `byteLength` is more than `contents` holds. */
      readonly truncated: boolean;
      /** The path is a symlink that leads outside `cwd`, which the engine reads but marks read-only. */
      readonly outsideRoot: boolean;
    }
  | { readonly kind: "binary" }
  | { readonly kind: "missing" };

/** The file read the viewer goes through, which takes a path relative to `cwd`, or an absolute one. */
export type ReadArtifact = (cwd: string, path: string) => Promise<ArtifactContents>;

/** A `projects.readFile` result as the viewer takes it. The engine marks a symlink out of `cwd` read-only. */
export const contentsOf = (file: {
  readonly exists?: boolean | undefined;
  readonly contents: string;
  readonly byteLength: number;
  readonly truncated: boolean;
  readonly readOnly?: boolean | undefined;
}): ArtifactContents =>
  file.exists === false
    ? { kind: "missing" }
    : {
        kind: "text",
        contents: file.contents,
        byteLength: file.byteLength,
        truncated: file.truncated,
        outsideRoot: file.readOnly === true,
      };

/** A file note draws at most this many characters, which bounds its first parse. */
export const NOTE_CHARS = 100_000;

export type NoteContents =
  | { readonly kind: "loading" }
  | { readonly kind: "text"; readonly text: string; readonly cut: boolean }
  | { readonly kind: "missing" }
  | { readonly kind: "refused" }
  | { readonly kind: "unreadable"; readonly reason: string };

/** A file note's body, read by its path under the board folder. A path that could leave the folder is never read. */
export async function readNote(
  read: ReadArtifact,
  boardDir: string,
  path: string,
): Promise<NoteContents> {
  if (!isNotePath(path)) return { kind: "refused" };
  const contents = await read(boardDir, path);
  if (contents.kind === "missing") return { kind: "missing" };
  if (contents.kind === "binary") return { kind: "unreadable", reason: "Not a text file." };
  if (contents.outsideRoot) return { kind: "refused" };
  return {
    kind: "text",
    text: contents.contents.slice(0, NOTE_CHARS),
    cut: contents.truncated || contents.contents.length > NOTE_CHARS,
  };
}

/** The store folders that hold artifacts, which keeps the listing out of `roles/` and the like. */
const ARTIFACT_FOLDERS: ReadonlyArray<string> = ["artifacts", "review", "inbox"];

/** Folders listed at once. The engine starts git for each, so a big store must not crowd out a save or a send. */
const LIST_BATCH = 4;

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

const trimSlashes = (path: string) => path.replace(/\/+$/, "");

/** Makes a board's artifacts from their paths under the board folder. */
export const artifactFrom = (board: {
  readonly workspaceRoot: string;
  readonly folder: string;
}) => {
  const directory = `${trimSlashes(board.workspaceRoot)}/${BOARDS_DIR}/${board.folder}`;
  return (ref: ArtifactRef): Artifact => ({ ...ref, absolutePath: `${directory}/${ref.path}` });
};

/** What the engine has listed of a board so far: each folder's own files and folders, by path under the board folder, "" for the board folder itself. */
export type FolderTree = Map<
  string,
  { readonly files: ReadonlyArray<string>; readonly folders: ReadonlyArray<string> }
>;

function forget(tree: FolderTree, folder: string) {
  const entry = tree.get(folder);
  tree.delete(folder);
  for (const child of entry?.folders ?? []) forget(tree, child);
}

/**
 * Lists `folders` again into `tree`. Every `projects.listEntries` call takes a path relative to its
 * `cwd`, because the engine refuses an absolute one.
 */
export async function listFolders(
  files: Pick<ProjectFiles, "list">,
  { workspaceRoot, folder: board }: { readonly workspaceRoot: string; readonly folder: string },
  tree: FolderTree,
  folders: ReadonlyArray<string>,
  signal?: AbortSignal,
): Promise<void> {
  const root = `${BOARDS_DIR}/${board}`;
  const listOne = async (folder: string) => {
    const entries = await files.list(workspaceRoot, folder === "" ? root : `${root}/${folder}`);
    const shown = (entries ?? [])
      .filter((entry) => !baseName(entry.path).startsWith("."))
      .map((entry) => ({ kind: entry.kind, path: entry.path.slice(root.length + 1) }));
    const children = shown
      .filter((entry) => entry.kind === "directory")
      .map((entry) => entry.path)
      .filter((path) => folder !== "" || ARTIFACT_FOLDERS.includes(path));
    const before = tree.get(folder);
    for (const gone of before?.folders ?? []) {
      if (!children.includes(gone)) forget(tree, gone);
    }
    // One asked for before it existed was kept as empty, so it is listed again now that it does.
    for (const child of before === undefined ? [] : children) {
      if (!before?.folders.includes(child)) forget(tree, child);
    }
    tree.set(folder, {
      files: shown.filter((entry) => entry.kind === "file").map((entry) => entry.path),
      folders: children,
    });
  };
  await inBatches(folders, LIST_BATCH, listOne, signal);
}

/** The folders a listing named that have not been listed themselves. */
export const unlistedFolders = (tree: FolderTree): ReadonlyArray<string> =>
  [...tree.values()].flatMap((entry) => entry.folders.filter((folder) => !tree.has(folder)));

/** Every file the tree reaches from the board folder. */
export function treePaths(tree: FolderTree): ReadonlyArray<string> {
  const paths: string[] = [];
  const pending = [""];
  for (let folder = pending.pop(); folder !== undefined; folder = pending.pop()) {
    const entry = tree.get(folder);
    for (const file of entry?.files ?? []) paths.push(file);
    pending.push(...(entry?.folders ?? []));
  }
  return paths;
}

/** The tree a full list of paths came from, so listing can go on from it folder by folder. */
export function treeOf(paths: Iterable<string>): FolderTree {
  const tree = new Map<string, { files: string[]; folders: string[] }>();
  const entryOf = (folder: string) => {
    const known = tree.get(folder);
    if (known !== undefined) return known;
    const entry = { files: [], folders: [] };
    tree.set(folder, entry);
    if (folder !== "") entryOf(parentOf(folder)).folders.push(folder);
    return entry;
  };
  entryOf("");
  for (const path of paths) entryOf(parentOf(path)).files.push(path);
  return tree;
}

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** The listed artifact at an absolute path. */
export const artifactAt = (
  { byName }: Pick<ArtifactIndex<Artifact>, "byName">,
  absolutePath: string,
): Artifact | undefined =>
  byName.get(baseName(absolutePath))?.find((artifact) => artifact.absolutePath === absolutePath);

/** The listed artifact a README's file line names, or undefined when the README lists a file that is not listed. */
export function readmeTarget(
  readme: Artifact,
  file: string,
  index: Pick<ArtifactIndex<Artifact>, "byName">,
): Artifact | undefined {
  const parts = readme.absolutePath.split("/").slice(0, -1);
  for (const segment of file.split("/")) {
    if (segment === "..") parts.pop();
    else if (segment !== "." && segment !== "") parts.push(segment);
  }
  return artifactAt(index, file.startsWith("/") ? file : parts.join("/"));
}
