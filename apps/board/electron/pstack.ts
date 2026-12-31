import type { PstackResult } from "../src/connection/engineState";
import type { LinuxHost } from "./wslEngine";

const REPO = "https://github.com/13kparkin/pstack-t3";
const GIT_TIMEOUT_MS = 120_000;
const REFRESH_EVERY_MS = 10 * 60_000;

// The folder is the board's own, in the WSL home. A new clone is shallow because only the latest
// skills are read.
const ANSWER = `dir="$HOME/.agent-board/pstack-t3"
answer() { printf '%s\\n%s\\n' "$dir" "$(git -C "$dir" rev-parse HEAD)"; }
`;
const ENSURE = `set -e
${ANSWER}if [ ! -d "$dir/.git" ]; then
  mkdir -p "$HOME/.agent-board"
  git clone -q --depth 1 -b main ${REPO} "$dir"
fi
answer
`;
// A checkout can lose files and keep its .git folder.
const REPAIR = `${ANSWER}[ ! -d "$dir/.git" ] || git -C "$dir" reset -q --hard
`;
// The fetch goes to a ref of its own, so the slow step changes no file that a send is reading.
const REFRESH = `set -e
${ANSWER}[ -d "$dir/.git" ]
git -C "$dir" fetch -q --depth 1 origin +refs/heads/main:refs/agent-board/next
git -C "$dir" reset -q --hard refs/agent-board/next
answer
`;

/** The `13kparkin/pstack-t3` checkout in the board's WSL folder, which every send reads and only a background fetch changes. */
export function createPstack(host: Pick<LinuxHost, "shell">, now: () => number = Date.now) {
  let found: PstackResult | null = null;
  let ensuring: Promise<PstackResult> | null = null;
  let refreshing: Promise<void> | null = null;
  let refreshedAt = Number.NEGATIVE_INFINITY;

  const run = async (script: string): Promise<PstackResult> => {
    const result = await host.shell(script, { timeoutMs: GIT_TIMEOUT_MS });
    const [dir = "", commit = ""] = result.stdout.trim().split("\n").slice(-2);
    if (result.exitCode === 0 && dir.startsWith("/")) return { ok: true, dir, commit };
    const detail = result.stderr.trim() || "git did not finish";
    return {
      ok: false,
      reason: `The pstack-t3 skills could not be fetched: ${detail}. The repo is private, so git needs your credentials in WSL (gh auth setup-git).`,
    };
  };

  /** Moves the checkout to the newest skills, at most every ten minutes. A failure changes nothing. */
  const refresh = () => {
    if (refreshing !== null || now() - refreshedAt < REFRESH_EVERY_MS) return;
    refreshedAt = now();
    refreshing = run(REFRESH)
      .then(
        (result) => {
          if (result.ok) found = result;
        },
        () => undefined,
      )
      .finally(() => {
        refreshing = null;
      });
  };

  /**
   * The checkout's folder and commit, at once when this run found it before. Only a missing
   * checkout waits, for its first clone, which callers share. `fresh` looks at the disk again.
   */
  const ensure = async (fresh = false): Promise<PstackResult> => {
    if (found === null || fresh) {
      ensuring ??= (fresh ? host.shell(REPAIR) : Promise.resolve())
        .then(() => run(ENSURE))
        .finally(() => {
          ensuring = null;
        });
      const result = await ensuring;
      found = result.ok ? result : null;
      if (result.ok) refresh();
      return result;
    }
    refresh();
    return found;
  };

  return { ensure, refresh };
}
