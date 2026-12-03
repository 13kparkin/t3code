import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { BOARDS_DIR } from "../src/domain/board";
import { parseCallNotes } from "../src/domain/callNotes";
import { parseProjectCallNotes, PROJECT_DIR } from "../src/domain/projectCalls";
import {
  CallId,
  SCREENS_DIR,
  ScreenTarget,
  type Shot,
  shotFile,
  shotSecond,
} from "../src/domain/recording";
import { createLocalStateFile } from "./localState";
import { type LinuxHost, shellQuote } from "./wslEngine";

/** Beside the transcript. The dot keeps it out of the Artifacts area's listing. */
const COPIES_DIR = ".screens";
const Copy = Schema.Struct({
  dir: Schema.String,
  folder: Schema.String,
  deleteAfter: Schema.String,
});
type Copy = typeof Copy.Type;
const isCallId = Schema.is(CallId);
const isFolder = Schema.is(ScreenTarget.fields.folder);
const decodeCopies = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Copy)),
);

/** An ended take of a call on this PC. Its screenshots are in `screens/`, named by second. */
interface ScreenTake {
  readonly dir: string;
  readonly startedAt: string;
  readonly deleteAfter: string;
}

const isShot = (name: string) => shotSecond(name) !== null;
const shotsIn = (screens: string) => {
  try {
    return NodeFS.readdirSync(screens).toSorted();
  } catch {
    return [];
  }
};

/**
 * The copies of call screenshots this PC put in board folders, kept in `screen-copies.json`, so they
 * go once the notes parse, at 7 days, or on Delete, after the takes themselves are gone.
 */
export function createScreenCopies(deps: {
  readonly file: string;
  readonly host: Pick<LinuxHost, "shell">;
  readonly now: () => Date;
}) {
  const store = createLocalStateFile(deps.file);
  const read = (): Readonly<Record<string, Copy>> =>
    Option.getOrElse(decodeCopies(store.read()), () => ({}));
  const write = (copies: Readonly<Record<string, Copy>>) =>
    store.write(JSON.stringify(copies, null, 2));

  /**
   * Runs `body` with `$d` set to the call's `.screens` and `$call` to its folder, on whichever board
   * the call is on now, since moving a call renames its folder. A symlink on the way is skipped.
   */
  const onCopy = (copy: Copy, callId: string, body: string) =>
    deps.host.shell(
      [
        `boards=${shellQuote(copy.dir.slice(0, -`/${copy.folder}/artifacts/calls/${callId}/${COPIES_DIR}`.length))}`,
        `for d in "$boards"/*/artifacts/calls/${callId}/${COPIES_DIR}; do`,
        `  call=\${d%/*}; calls=\${call%/*}; art=\${calls%/*}; board=\${art%/*}`,
        `  for p in "$board" "$art" "$calls" "$call" "$d"; do [ ! -L "$p" ] || continue 2; done`,
        `  if [ -d "$d" ]; then ${body}; fi`,
        "done",
      ].join("\n"),
    );

  const remove = async (callId: string) => {
    const copy = read()[callId];
    if (copy === undefined) return true;
    // A hand-edited file must not point `rm -rf` anywhere but a call's `.screens`.
    const gone =
      !isCallId(callId) ||
      !isFolder(copy.folder) ||
      !copy.dir.endsWith(`/${copy.folder}/artifacts/calls/${callId}/${COPIES_DIR}`) ||
      (await onCopy(copy, callId, 'rm -rf -- "$d" || exit 1')).exitCode === 0;
    if (gone) {
      const { [callId]: _copy, ...rest } = read();
      write(rest);
    }
    return gone;
  };

  const notesSaved = async (copy: Copy, callId: string) => {
    if (!isCallId(callId) || !isFolder(copy.folder)) return false;
    const notes = await onCopy(
      copy,
      callId,
      '[ ! -L "$call/notes.json" ] && cat -- "$call/notes.json"; exit',
    );
    if (notes.exitCode !== 0) return false;
    const parse = copy.folder === PROJECT_DIR ? parseProjectCallNotes : parseCallNotes;
    return Result.isSuccess(parse(notes.stdout));
  };

  return {
    list: () => Object.keys(read()),
    hasShots: (takes: ReadonlyArray<ScreenTake>) =>
      takes.some((take) => shotsIn(NodePath.join(take.dir, SCREENS_DIR)).some(isShot)),
    remove,
    /** Copies every take's screenshots beside the transcript, named by their second in the call. */
    place: async (
      { callId, workspaceRoot, folder }: ScreenTarget,
      takesOf: (callId: string) => ReadonlyArray<ScreenTake>,
    ): Promise<Shot[]> => {
      const ordered = takesOf(callId).toSorted(
        (a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt),
      );
      const first = Date.parse(ordered[0]?.startedAt ?? "");
      const files = ordered.flatMap((take) => {
        const screens = NodePath.join(take.dir, SCREENS_DIR);
        return shotsIn(screens).flatMap((name) => {
          const seconds = shotSecond(name);
          if (seconds === null) return [];
          const start = Date.parse(take.startedAt) - first + seconds * 1000;
          return [{ screens, name, start, copy: shotFile(start / 1000) }];
        });
      });
      if (files.length === 0) return [];

      const board = `${workspaceRoot.replace(/\/+$/, "")}/${BOARDS_DIR}/${folder}`;
      const dir = `${board}/artifacts/calls/${callId}/${COPIES_DIR}`;
      const deleteAfter = ordered.map((take) => take.deleteAfter).toSorted()[0] ?? "";
      // Written before the copy, so a copy that fails halfway still goes at 7 days.
      write({ ...read(), [callId]: { dir, folder, deleteAfter } });
      const sources = [...new Set(files.map((file) => file.screens))];
      const script = [
        "set -e",
        `test -d ${shellQuote(board)}`,
        `mkdir -p ${shellQuote(dir)}`,
        ...sources.flatMap((screens, index) => [
          `src${index}=$(wslpath -u ${shellQuote(screens)})`,
          ...files
            .filter((file) => file.screens === screens)
            .map((file) => `cp "$src${index}/${file.name}" ${shellQuote(`${dir}/${file.copy}`)}`),
        ]),
      ].join("\n");
      // Up to 600 files a take cross from the Windows drive, past the host's 20 s default.
      const copied = await deps.host.shell(script, { timeoutMs: 120_000 });
      if (copied.exitCode !== 0) {
        throw new Error(
          copied.stderr.trim() || "The screenshots could not be copied to the board folder.",
        );
      }
      return files.map((file) => ({ start: file.start, file: `${COPIES_DIR}/${file.copy}` }));
    },
    /** Deletes each named copy whose notes parse or whose 7 days are up, and says whether any went. One that cannot go stays listed. */
    settle: async (callIds: ReadonlyArray<string>) => {
      const now = deps.now().getTime();
      let removed = false;
      for (const callId of callIds) {
        const copy = read()[callId];
        if (copy === undefined) continue;
        if (Date.parse(copy.deleteAfter) <= now || (await notesSaved(copy, callId))) {
          removed = (await remove(callId)) || removed;
        }
      }
      return removed;
    },
  };
}
