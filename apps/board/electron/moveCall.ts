import * as Schema from "effect/Schema";

import { CallId } from "../src/domain/recording";
import { Folder } from "../src/domain/board";
import type { MoveFilesInput } from "../src/connection/engineState";
import { type LinuxHost, shellQuote } from "./wslEngine";

// `mv -T` renames the folder whole and never into an existing one. A source with no transcript
// means the move is done, never transcribed, or holds a late agent's stray notes.
const BODY = String.raw`
src=$a/artifacts/calls/$id; dst=$b/artifacts/calls/$id
grep -qF -- "\"id\": \"$board\"" "$a/board.json" 2>/dev/null && [ -f "$b/board.json" ] || { echo "refused boards"; exit 0; }
[ -f "$src/transcript.md" ] || { echo moved; exit 0; }
[ ! -f "$dst/transcript.md" ] || { echo "refused conflict"; exit 0; }
[ ! -e "$dst" ] || mv -T "$dst" "$dst.stray-$move" || exit 1
[ ! -f "$src/notes.json" ] || mv "$src/notes.json" "$src/notes.moved-$move.json" || exit 1
mkdir -p "$b/artifacts/calls" && mv -T "$src" "$dst" && echo moved
`;

const Line = Schema.String.check(Schema.isPattern(/^[^\n\t"]+$/));
/** The renderer's request, checked before any of it reaches a shell. */
export const decodeMoveFiles = Schema.decodeUnknownOption(
  Schema.Struct({
    root: Schema.String.check(Schema.isPattern(/^\/[^\n\t"]*$/)),
    from: Folder,
    to: Folder,
    callId: CallId,
    moveId: CallId,
    fromBoardId: Line,
  }),
);

/** Moves a call's artifacts folder between two boards in the engine's Linux. Resolves to `moved` or `refused <reason>`. */
export async function moveCallFiles(
  host: Pick<LinuxHost, "shell">,
  input: MoveFilesInput,
): Promise<string> {
  if (input.from === input.to) return "refused request";
  const script = [
    `a=${shellQuote(`${input.root}/.agentboard/${input.from}`)}`,
    `b=${shellQuote(`${input.root}/.agentboard/${input.to}`)}`,
    `id=${shellQuote(input.callId)}`,
    `move=${shellQuote(input.moveId)}`,
    `board=${shellQuote(input.fromBoardId)}`,
    BODY,
  ].join("\n");
  const result = await host.shell(script, { timeoutMs: 60_000 });
  const answer = result.stdout.trim();
  if (result.exitCode !== 0 || answer === "") {
    throw new Error(`The call's folder did not move. ${result.stderr.trim()}`);
  }
  return answer;
}
