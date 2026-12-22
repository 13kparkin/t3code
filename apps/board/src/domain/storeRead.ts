import { CLOUD_RUNS_FILE } from "./cloudRun";

export const STORE_FILE_CAP_BYTES = 1024 * 1024;
export const STORE_FILE_WARN_BYTES = 768 * 1024;

const bytes = (count: number) => `${count.toLocaleString("en-US")} bytes`;
const LIMIT = `the engine's ${STORE_FILE_CAP_BYTES.toLocaleString("en-US")}-byte read limit`;

export class FileTooLargeError extends Error {
  readonly path: string;
  readonly byteLength: number;
  constructor(path: string, byteLength: number) {
    super(`${path} is ${bytes(byteLength)}, past ${LIMIT}.`);
    this.path = path;
    this.byteLength = byteLength;
  }
}

export function fileText(
  path: string,
  result: {
    readonly exists?: boolean | undefined;
    readonly truncated: boolean;
    readonly byteLength: number;
    readonly contents: string;
  },
): string | null {
  if (result.exists === false) return null;
  if (result.truncated) throw new FileTooLargeError(path, result.byteLength);
  return result.contents;
}

export interface OversizeFile {
  readonly name: string;
  readonly byteLength: number;
}

export function oversizeNotice(file: OversizeFile, hasEarlierRead: boolean): string {
  if (file.byteLength <= STORE_FILE_CAP_BYTES) {
    return `${file.name} is ${bytes(file.byteLength)} of ${LIMIT}. Ask the orchestrator to compact the store.`;
  }
  return hasEarlierRead
    ? `${file.name} is ${bytes(file.byteLength)}, past ${LIMIT}. The board shows its last full read. Ask the orchestrator to compact the store.`
    : `${file.name} is ${bytes(file.byteLength)}, past ${LIMIT}. The board cannot show it until the orchestrator compacts the store.`;
}

type StoreField =
  | "tickets"
  | "forYou"
  | "decisions"
  | "additions"
  | "details"
  | "docs"
  | "cloudRuns"
  | "preferences";

const FIELD_OF = new Map<string, StoreField>([
  ["tickets.json", "tickets"],
  ["foryou.jsonl", "forYou"],
  ["decisions.tsv", "decisions"],
  ["additions.json", "additions"],
  ["ticket-details.json", "details"],
  ["docs.json", "docs"],
  [CLOUD_RUNS_FILE, "cloudRuns"],
  ["preferences.md", "preferences"],
]);

export const oversizeNotices = (
  files: { readonly oversize: ReadonlyArray<OversizeFile> } & Partial<
    Record<StoreField, string | null>
  >,
): ReadonlyArray<OversizeFile & { readonly notice: string }> =>
  files.oversize.map((file) => {
    const field = FIELD_OF.get(file.name);
    return { ...file, notice: oversizeNotice(file, field !== undefined && files[field] != null) };
  });

export const sameOversize = (
  left: ReadonlyArray<OversizeFile>,
  right: ReadonlyArray<OversizeFile>,
) =>
  left.length === right.length &&
  left.every(
    (file, index) =>
      file.name === right[index]?.name && file.byteLength === right[index]?.byteLength,
  );

function settleStoreFile(
  name: string,
  result: PromiseSettledResult<string | null>,
  before: string | null | undefined,
  lastOversize: ReadonlyArray<OversizeFile> | undefined,
) {
  const kept = lastOversize?.find((file) => file.name === name) ?? null;
  if (result.status === "rejected") {
    const tooLarge = result.reason instanceof FileTooLargeError ? result.reason : null;
    return {
      text: before ?? null,
      fresh: false,
      unreadable: tooLarge === null,
      oversize: tooLarge === null ? kept : { name, byteLength: tooLarge.byteLength },
    };
  }
  const text = result.value;
  const keptFromFailedRead = (kept?.byteLength ?? 0) > STORE_FILE_CAP_BYTES;
  const size =
    text === null
      ? 0
      : text !== before || keptFromFailedRead
        ? new TextEncoder().encode(text).length
        : (kept?.byteLength ?? 0);
  return {
    text,
    fresh: true,
    unreadable: false,
    oversize: size >= STORE_FILE_WARN_BYTES ? { name, byteLength: size } : null,
  };
}

/** Reads each store file on its own. Null when every read failed for a reason other than size. */
export async function settleStoreFiles<K extends string>(
  names: Readonly<Record<K, string>>,
  read: (name: string) => Promise<string | null>,
  last:
    | ({ readonly oversize: ReadonlyArray<OversizeFile> } & Partial<
        Record<NoInfer<K>, string | null>
      >)
    | null,
) {
  const pending = Object.entries<string>(names).map(([key, name]) => ({
    key,
    name,
    result: Promise.allSettled([read(name)]),
  }));
  const settled = [];
  for (const file of pending) {
    const [result] = await file.result;
    // SAFETY: Object.entries of a Record<K, string> yields only K keys.
    settled.push({
      key: file.key,
      ...settleStoreFile(file.name, result, last?.[file.key as K], last?.oversize),
    });
  }
  if (settled.every((file) => file.unreadable)) return null;
  return {
    files: {
      // SAFETY: settled holds exactly one entry per key of names.
      ...(Object.fromEntries(settled.map((file) => [file.key, file.text])) as Record<
        K,
        string | null
      >),
      oversize: settled.flatMap((file) => (file.oversize === null ? [] : [file.oversize])),
    },
    fresh: new Set(settled.flatMap((file) => (file.fresh ? [file.key] : []))),
  };
}

export const nullIfTooLarge = (read: Promise<string | null>) =>
  read.catch((cause: unknown) =>
    cause instanceof FileTooLargeError ? null : Promise.reject(cause),
  );
