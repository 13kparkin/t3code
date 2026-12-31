export const ARTIFACT_KINDS = [
  "screenshot",
  "video",
  "proof",
  "script",
  "diff",
  "report",
  "brief",
  "review",
  "plan",
  "design",
  "decisions",
] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

export const KIND_LABEL = {
  screenshot: "Screenshot",
  video: "Video",
  proof: "Proof",
  script: "Script",
  diff: "Diff",
  report: "Report",
  brief: "Brief",
  review: "Review",
  plan: "Plan",
  design: "Design",
  decisions: "Decisions",
} as const satisfies Record<ArtifactKind, string>;

interface Folder {
  readonly kind: ArtifactKind | null;
  readonly keyed: boolean;
}

/** The top-level folders of a store that hold artifacts. A file in the store's root is one only when `ROOT_FILES` names it. */
const FOLDERS = {
  // `artifacts/<KEY>/` holds a ticket's evidence, so its extension says what each file is.
  artifacts: { kind: null, keyed: true },
  review: { kind: "review", keyed: true },
  inbox: { kind: "brief", keyed: false },
} as const satisfies Record<string, Folder>;

const BY_EXTENSION = {
  png: "screenshot",
  jpg: "screenshot",
  jpeg: "screenshot",
  gif: "screenshot",
  webp: "screenshot",
  mp4: "video",
  m4v: "video",
  webm: "video",
  mov: "video",
  mkv: "video",
  avi: "video",
  ogv: "video",
  m2t: "video",
  m2ts: "video",
  sh: "script",
  mts: "script",
  ts: "script",
  mjs: "script",
  js: "script",
  py: "script",
  patch: "diff",
  diff: "diff",
  md: "report",
} as const satisfies Record<string, ArtifactKind>;

/** What a file is called decides its kind before its folder or extension does. */
const BY_NAME = {
  "README.txt": "report",
  "plan.md": "plan",
  "brief.md": "brief",
  "design.md": "design",
  "decisions.tsv": "decisions",
} as const satisfies Record<string, ArtifactKind>;

/** The files in the store's root that are artifacts. Every other root file is the store's own. */
const ROOT_FILES = {
  "plan.md": true,
  "brief.md": true,
  "design.md": true,
  "decisions.tsv": true,
} as const satisfies Record<string, true>;

/** A name from a path is untrusted, so `constructor` must not find an inherited member. */
const own = <V>(table: Readonly<Record<string, V>>, key: string): V | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

export interface ArtifactRef {
  /** The path under the store folder, with `/` separators. */
  readonly path: string;
  readonly name: string;
  readonly kind: ArtifactKind;
  /** The ticket the file is evidence for, or null for a board-level file. */
  readonly ticketKey: string | null;
}

export const isImagePath = (path: string): boolean =>
  own(BY_EXTENSION, extensionOf(path.slice(path.lastIndexOf("/") + 1))) === "screenshot";

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
}

/**
 * The artifact a path under the store folder is, or null for a file that is not one, such as
 * `tickets.json`.
 */
export function classifyArtifact(path: string): ArtifactRef | null {
  const segments = path.split("/");
  if (segments.some((segment) => segment === "")) return null;
  const name = segments.at(-1) ?? "";
  const [first = ""] = segments;
  const inFolder = segments.length > 1;
  const extension = extensionOf(name);

  const folder = inFolder ? (own(FOLDERS, first) ?? null) : null;
  if (inFolder ? folder === null : own(ROOT_FILES, name) === undefined) return null;

  const byExtension = own(BY_EXTENSION, extension);
  const kind = own(BY_NAME, name) ?? folder?.kind ?? byExtension ?? "proof";
  const ticketKey = folder?.keyed === true && segments.length > 2 ? (segments[1] ?? null) : null;
  return { path, name, kind, ticketKey };
}

/** A cloud run's copy under `artifacts/<ticket>/cloud/`, which never stands in for the ticket's own evidence. */
export const isCloudCopy = (path: string): boolean => path.split("/")[2] === "cloud";

/** A ticket's own evidence file by name. */
export const evidenceFile = <A extends ArtifactRef>(
  artifacts: ReadonlyArray<A> | undefined,
  name: string,
): A | undefined =>
  artifacts?.find((artifact) => artifact.name === name && !isCloudCopy(artifact.path));

/** A board's artifacts, and the lookups the board draws from. A ticket whose files did not change keeps its array. */
export interface ArtifactIndex<A extends ArtifactRef> {
  readonly byPath: ReadonlyMap<string, A>;
  /** By the ticket key in the path, whether or not a ticket carries it, in reading order. */
  readonly byTicket: ReadonlyMap<string, ReadonlyArray<A>>;
  /** Files no ticket key claims. */
  readonly loose: ReadonlyArray<A>;
  readonly byName: ReadonlyMap<string, ReadonlyArray<A>>;
}

export const EMPTY_INDEX: ArtifactIndex<never> = {
  byPath: new Map<string, never>(),
  byTicket: new Map<string, ReadonlyArray<never>>(),
  loose: [],
  byName: new Map<string, ReadonlyArray<never>>(),
};

const push = <K, V>(lists: Map<K, V[]>, key: K, value: V) => {
  const list = lists.get(key);
  if (list === undefined) lists.set(key, [value]);
  else list.push(value);
};

const { compare } = new Intl.Collator();
const PATHS_PER_STEP = 2_000;

/**
 * Indexes a listing's paths, reusing `previous`' artifacts, and returns `previous` itself when the
 * files are the same. It yields between steps, so the caller can spread a big store over frames.
 */
export function* indexArtifacts<A extends ArtifactRef>(
  paths: ReadonlyArray<string>,
  previous: ArtifactIndex<A> | null,
  create: (ref: ArtifactRef) => A,
): Generator<void, ArtifactIndex<A>> {
  const byPath = new Map<string, A>();
  const groups = new Map<string, A[]>();
  const loose: A[] = [];
  const byName = new Map<string, A[]>();
  const changed = new Set<string | null>();
  for (const [at, path] of paths.entries()) {
    if (at % PATHS_PER_STEP === PATHS_PER_STEP - 1) yield;
    let artifact = previous?.byPath.get(path);
    if (artifact === undefined) {
      const ref = classifyArtifact(path);
      if (ref === null) continue;
      artifact = create(ref);
      changed.add(ref.ticketKey);
    }
    byPath.set(path, artifact);
    push(byName, artifact.name, artifact);
    if (artifact.ticketKey === null) loose.push(artifact);
    else push(groups, artifact.ticketKey, artifact);
  }
  if (previous !== null && changed.size === 0 && byPath.size === previous.byPath.size) {
    return previous;
  }
  const byTicket = new Map<string, ReadonlyArray<A>>();
  for (const [key, group] of groups) {
    const kept = previous?.byTicket.get(key);
    // With no new file and the same count, the files are the same ones.
    if (kept !== undefined && !changed.has(key) && kept.length === group.length) {
      byTicket.set(key, kept);
    } else {
      yield;
      byTicket.set(
        key,
        group.toSorted((a, b) => compare(a.path, b.path)),
      );
    }
  }
  return { byPath, byTicket, loose, byName };
}

/** Board-level files, and files for a key no ticket carries, which would otherwise show nowhere. */
export const boardFiles = <A extends ArtifactRef>(
  index: ArtifactIndex<A>,
  ticketKeys: ReadonlySet<string>,
): ReadonlyArray<A> => [
  ...index.loose,
  ...[...index.byTicket].flatMap(([key, files]) => (ticketKeys.has(key) ? [] : files)),
];

/** The files directly in `folder` ("" for the board folder) and the folders under it, with how many files each holds, both in reading order. */
export function folderView<A extends Pick<ArtifactRef, "path">>(
  artifacts: ReadonlyArray<A>,
  folder: string,
) {
  const prefix = folder === "" ? "" : `${folder}/`;
  const files: A[] = [];
  const counts = new Map<string, number>();
  for (const artifact of artifacts) {
    if (!artifact.path.startsWith(prefix)) continue;
    const rest = artifact.path.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash === -1) {
      files.push(artifact);
    } else {
      const path = prefix + rest.slice(0, slash);
      counts.set(path, (counts.get(path) ?? 0) + 1);
    }
  }
  // Compared with its slash, a folder sorts where its files would.
  const folders = [...counts]
    .toSorted(([a], [b]) => compare(`${a}/`, `${b}/`))
    .map(([path, count]) => ({ path, name: path.slice(path.lastIndexOf("/") + 1), count }));
  return { files: files.toSorted((a, b) => compare(a.path, b.path)), folders };
}

export interface ReadmeEntry {
  /** The file as the README wrote it, relative to the README's folder. */
  readonly file: string;
  /** What the README says the file proves, or an empty string when it says nothing. */
  readonly proves: string;
}

// A file line starts at the left edge with a path that has an extension or ends in `/`,
// and has nothing after it, or its description after two spaces.
const FILE_LINE = /^(\S+\.[A-Za-z0-9]+|\S+\/)(?:\s{2,}(\S.*))?\s*$/;

/**
 * The files a ticket's `README.txt` lists and what each proves. Evidence READMEs put the file on
 * its own line with the description indented under it, or on the same line after two spaces.
 */
export function parseReadme(text: string): ReadonlyArray<ReadmeEntry> {
  const entries: Array<{ file: string; lines: string[] }> = [];
  for (const line of text.split(/\r?\n/)) {
    const match = FILE_LINE.exec(line);
    if (match !== null) {
      entries.push({ file: match[1] ?? "", lines: match[2] === undefined ? [] : [match[2]] });
    } else if (/^\s+\S/.test(line)) {
      entries.at(-1)?.lines.push(line.trim());
    } else if (line.trim() !== "" && entries.at(-1) !== undefined) {
      // A prose line at the left edge ends the entry above it.
      entries.push({ file: "", lines: [] });
    }
  }
  return entries
    .filter((entry) => entry.file !== "")
    .map((entry) => ({ file: entry.file, proves: entry.lines.join(" ").replace(/\s+/g, " ") }));
}
