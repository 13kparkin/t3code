import * as Schema from "effect/Schema";

import { type MoveAnswer, MoveFilesInput } from "../src/domain/board";
import { type LinuxHost, shellQuote } from "./wslEngine";

// `mv -T` renames the folder whole and never into an existing one. A source with no transcript
// means the move is done, never transcribed, or holds a late agent's stray notes. Agents can write
// under .agentboard, so a symlinked folder there is refused rather than followed out of it.
const BODY = String.raw`
src=$a/artifacts/calls/$id; dst=$b/artifacts/calls/$id
grep -qF -- "\"id\": \"$board\"" "$a/board.json" 2>/dev/null && [ -f "$b/board.json" ] || { echo "refused boards"; exit 0; }
for link in "$boards" "$a" "$b" "$a/artifacts" "$a/artifacts/calls" "$b/artifacts" "$b/artifacts/calls" "$src" "$dst"; do
  [ ! -L "$link" ] || { echo "refused link"; exit 0; }
done
[ -f "$src/transcript.md" ] || { echo moved; exit 0; }
[ ! -f "$dst/transcript.md" ] || { echo "refused conflict"; exit 0; }
[ ! -e "$dst" ] || mv -T "$dst" "$dst.stray-$move" || exit 1
[ ! -f "$src/notes.json" ] || mv "$src/notes.json" "$src/notes.moved-$move.json" || exit 1
mkdir -p "$b/artifacts/calls" && mv -T "$src" "$dst" && echo moved
`;

export const decodeMoveFiles = Schema.decodeUnknownOption(MoveFilesInput);

const isAnswer = (text: string): text is MoveAnswer =>
  text === "moved" || text.startsWith("refused ");

export async function moveCallFiles(
  host: Pick<LinuxHost, "shell">,
  input: MoveFilesInput,
): Promise<MoveAnswer> {
  if (input.from === input.to) return "refused request";
  const script = [
    `boards=${shellQuote(`${input.root}/.agentboard`)}`,
    `a="$boards"/${shellQuote(input.from)}`,
    `b="$boards"/${shellQuote(input.to)}`,
    `id=${shellQuote(input.callId)}`,
    `move=${shellQuote(input.moveId)}`,
    `board=${shellQuote(input.fromBoardId)}`,
    BODY,
  ].join("\n");
  const result = await host.shell(script, { timeoutMs: 60_000 });
  const answer = result.stdout.trim();
  if (result.exitCode !== 0 || !isAnswer(answer)) {
    // `mv: cannot move '<long path>' to '<long path>': Permission denied` ends in its reason.
    const reason = result.stderr.trim().split("\n").at(-1)?.split(": ").at(-1);
    throw new Error(`The call's folder did not move: ${reason || "no answer"}.`);
  }
  return answer;
}
