import { isNotePath } from "../domain/additions";
import { type ArtifactRef, classifyArtifact } from "../domain/artifact";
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

/** Folders listed at once, which keeps a big store from flooding the socket. */
const LIST_BATCH = 16;

const trimSlashes = (path: string) => path.replace(/\/+$/, "");
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Runs `run` over `items` a batch at a time, in order. */
async function inBatches<T, R>(
  items: ReadonlyArray<T>,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (let start = 0; start < items.length; start += LIST_BATCH) {
    results.push(...(await Promise.all(items.slice(start, start + LIST_BATCH).map(run))));
  }
  return results;
}

async function walk(files: ProjectFiles, cwd: string, directory: string): Promise<string[]> {
  const found: string[] = [];
  let level = [directory];
  while (level.length > 0) {
    const next: string[] = [];
    const listings = await inBatches(level, (path) => files.list(cwd, path));
    for (const entry of listings.flatMap((listing) => listing ?? [])) {
      if (baseName(entry.path).startsWith(".")) continue;
      (entry.kind === "directory" ? next : found).push(entry.path);
    }
    level = next;
  }
  return found;
}

/** Every `projects.listEntries` call takes a path relative to its `cwd`, because the engine refuses an absolute one. */
export async function listArtifacts(
  files: ProjectFiles,
  { workspaceRoot, folder }: { readonly workspaceRoot: string; readonly folder: string },
): Promise<ReadonlyArray<Artifact>> {
  const root = `${BOARDS_DIR}/${folder}`;
  const top = (await files.list(workspaceRoot, root)) ?? [];
  const nested = await inBatches(
    top.filter(
      (entry) => entry.kind === "directory" && ARTIFACT_FOLDERS.includes(baseName(entry.path)),
    ),
    (entry) => walk(files, workspaceRoot, entry.path),
  );
  const paths = [
    ...top.filter((entry) => entry.kind === "file").map((entry) => entry.path),
    ...nested.flat(),
  ];
  return paths
    .flatMap((path): Artifact[] => {
      const ref = classifyArtifact(path.slice(root.length + 1));
      return ref === null
        ? []
        : [{ ...ref, absolutePath: `${trimSlashes(workspaceRoot)}/${path}` }];
    })
    .toSorted((a, b) => a.absolutePath.localeCompare(b.absolutePath));
}

/** The listed artifact a README's file line names, or undefined when the README lists a file that is not listed. */
export function readmeTarget(
  readme: Artifact,
  file: string,
  artifacts: ReadonlyArray<Artifact>,
): Artifact | undefined {
  const parts = readme.absolutePath.split("/").slice(0, -1);
  for (const segment of file.split("/")) {
    if (segment === "..") parts.pop();
    else if (segment !== "." && segment !== "") parts.push(segment);
  }
  const wanted = file.startsWith("/") ? file : parts.join("/");
  return artifacts.find((artifact) => artifact.absolutePath === wanted);
}
