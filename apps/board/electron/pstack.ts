import type { PstackResult } from "../src/connection/engineState";
import type { LinuxHost } from "./wslEngine";

const REPO = "https://github.com/13kparkin/pstack-t3";
const GIT_TIMEOUT_MS = 120_000;
const REFRESH_EVERY_MS = 10 * 60_000;

// The folder is the board's own, in the WSL home. A new clone is shallow because only the latest
// skills are read. Naming the .git folder keeps a broken checkout from resetting a repository above it.
const CHECKOUT = `dir="$HOME/.agent-board/pstack-t3"
own() { git --git-dir="$dir/.git" --work-tree="$dir" "$@"; }
`;
const ENSURE = `set -e
${CHECKOUT}if [ ! -d "$dir/.git" ]; then
  mkdir -p "$HOME/.agent-board"
  git clone -q --depth 1 -b main ${REPO} "$dir"
fi
printf '%s\\n' "$dir"
`;
// A checkout can lose files and keep its .git folder.
const REPAIR = `${CHECKOUT}[ ! -d "$dir/.git" ] || own reset -q --hard
`;
// The fetch goes to a ref of its own, so the slow step changes no file that a send is reading.
const REFRESH = `set -e
${CHECKOUT}[ -d "$dir/.git" ]
own fetch -q --depth 1 origin +refs/heads/main:refs/agent-board/next
own reset -q --hard refs/agent-board/next
`;

/** The `13kparkin/pstack-t3` checkout in the board's WSL folder, which every send reads. */
export function createPstack(host: Pick<LinuxHost, "shell">) {
  let found: PstackResult | null = null;
  let ensuring: Promise<PstackResult> | null = null;
  let refreshing = false;
  let refreshedAt = Number.NEGATIVE_INFINITY;

  const run = async (script: string): Promise<PstackResult> => {
    const result = await host.shell(script, { timeoutMs: GIT_TIMEOUT_MS });
    const dir = result.stdout.trim().split("\n").at(-1) ?? "";
    if (result.exitCode === 0 && dir.startsWith("/")) return { ok: true, dir };
    const detail = result.stderr.trim() || "git did not finish";
    return {
      ok: false,
      reason: `The pstack-t3 skills could not be fetched: ${detail}. The repo is private, so git needs your credentials in WSL (gh auth setup-git).`,
    };
  };

  /** Moves the checkout to the newest skills, at most every ten minutes. A failure changes nothing. */
  const refresh = () => {
    if (refreshing || Date.now() - refreshedAt < REFRESH_EVERY_MS) return;
    refreshing = true;
    refreshedAt = Date.now();
    void host
      .shell(REFRESH, { timeoutMs: GIT_TIMEOUT_MS })
      .catch(() => undefined)
      .finally(() => {
        refreshing = false;
      });
  };

  /**
   * The checkout's folder. Only a missing checkout waits on the network, for a first
   * clone that callers share. `fresh` looks at the disk again.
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
