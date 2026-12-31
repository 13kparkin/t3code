import * as Schema from "effect/Schema";

import {
  type ArtifactListing,
  type ArtifactListingRequest,
  parseListing,
} from "../src/domain/artifactListing";
import { BOARDS_DIR } from "../src/domain/board";
import { type LinuxHost, shellQuote } from "./wslEngine";

/** Longer than the script's own limit, because killing wsl.exe can leave its Linux child running. */
const TIMEOUT_MS = 10_000;
/** A longer list prints nothing, because a cut one would read as complete. */
const MAX_LIST_LENGTH = 32 * 1024 * 1024;

const isSegment = (text: string) => text !== "." && text !== "..";
/** Checks a request before any of it reaches the script. */
export const decodeListingRequest = Schema.decodeUnknownOption(
  Schema.Struct({
    root: Schema.String.check(
      Schema.isPattern(/^\/[^\n\0]*$/),
      Schema.makeFilter((path) => path.split("/").every(isSegment)),
    ),
    folder: Schema.String.check(Schema.isPattern(/^[^/\n\0]+$/), Schema.makeFilter(isSegment)),
    token: Schema.NullOr(Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/))),
  }),
);

// It follows links and skips dot names, as the engine's own listing does. The root's files are listed
// too, because a board keeps `plan.md` and the like there. A file name with a newline would read as
// two paths, so it is skipped. `find` exits 1 for a folder it cannot read, which counts as absent,
// and `timeout` or a missing command exits 124 or more.
const script = (
  directory: string,
  token: string,
  maxLength: number,
) => `cd ${shellQuote(directory)} || exit 0
list=$(timeout 8 find -L . -mindepth 1 \\( -name '.*' -o -path '*
*' \\) -prune -o -type d \\( -path ./artifacts -o -path './artifacts/*' -o -path ./review -o -path './review/*' -o -path ./inbox -o -path './inbox/*' \\) -o -type d -prune -o -type f -print 2>/dev/null)
[ $? -lt 124 ] || exit 0
list=$(printf '%s\\n' "$list" | sed 's|^\\./||' | LC_ALL=C sort)
[ \${#list} -le ${maxLength} ] || exit 0
sum=$(printf '%s' "$list" | sha256sum) || exit 0
sum=\${sum%% *}
[ "$sum" = ${shellQuote(token)} ] && { printf 'same %s\\n' "$sum"; exit 0; }
printf 'list %s\\n%s\\n' "$sum" "$list"
`;

/**
 * Lists a board's files with one script on the engine's machine, where the engine would start git
 * for each folder. Null when it cannot answer, or when the engine is named by URL and so may be on
 * another machine.
 */
export async function listArtifactPaths(
  host: Pick<LinuxHost, "shell">,
  engineUrl: string | undefined,
  { root, folder, token }: ArtifactListingRequest,
  maxLength = MAX_LIST_LENGTH,
): Promise<ArtifactListing | null> {
  if (engineUrl !== undefined) return null;
  const directory = `${root.replace(/\/+$/, "")}/${BOARDS_DIR}/${folder}`;
  const result = await host.shell(script(directory, token ?? "", maxLength), {
    timeoutMs: TIMEOUT_MS,
  });
  return result.exitCode === 0 ? parseListing(result.stdout) : null;
}
