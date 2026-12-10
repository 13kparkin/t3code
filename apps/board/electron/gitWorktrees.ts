import { LAB_REPO } from "../src/domain/board";
import { type LinuxHost, shellQuote } from "./wslEngine";

/** `git worktree list --porcelain -z` for a project root in WSL, or null when git cannot list it. */
export async function listGitWorktrees(
  host: Pick<LinuxHost, "shell">,
  projectRoot: string,
): Promise<string | null> {
  if (!projectRoot.startsWith("/")) return null;
  const result = await host.shell(
    `git -C ${shellQuote(projectRoot)} worktree list --porcelain -z\n`,
    {
      timeoutMs: 10_000,
    },
  );
  return result.exitCode === 0 ? result.stdout : null;
}

/** Whether an `origin` branch holds a worktree's HEAD, or null when git cannot tell. */
export async function headOnOrigin(
  host: Pick<LinuxHost, "shell">,
  worktree: string,
): Promise<boolean | null> {
  if (!worktree.startsWith("/")) return null;
  const result = await host.shell(
    `git -C ${shellQuote(worktree)} branch -r --contains HEAD --list 'origin/*'\n`,
    { timeoutMs: 10_000 },
  );
  return result.exitCode === 0 ? result.stdout.trim() !== "" : null;
}

/** `git ls-remote --heads` of the lab repo for these run branches, with the user's own git login, or null when git fails. */
export async function labHeads(
  host: Pick<LinuxHost, "shell">,
  branches: ReadonlyArray<string>,
): Promise<string | null> {
  if (branches.length === 0) return "";
  const refs = branches.map((branch) => shellQuote(`refs/heads/${branch}`)).join(" ");
  const result = await host.shell(
    `GIT_TERMINAL_PROMPT=0 git ls-remote --heads ${shellQuote(`https://github.com/${LAB_REPO}.git`)} ${refs}\n`,
    { loginPath: true, timeoutMs: 30_000 },
  );
  return result.exitCode === 0 ? result.stdout : null;
}
