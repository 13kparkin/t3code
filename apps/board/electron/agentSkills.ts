import { type LinuxHost, shellQuote } from "./wslEngine";

function quotedShellPath(path: string): string {
  const trimmed = path.trim().replace(/\/+$/, "");
  if (trimmed === "~") return `"$HOME"`;
  if (trimmed.startsWith("~/")) return `"$HOME"/${shellQuote(trimmed.slice(2))}`;
  return shellQuote(trimmed);
}

/**
 * The SKILL.md files under `<project>/.agents/skills`, `~/.agents/skills`, and `<pstack>/skills`
 * in WSL, project first. Each is a record separator, its absolute path, a newline, and its first 4 KB.
 */
export async function listAgentSkills(
  host: Pick<LinuxHost, "shell">,
  projectRoot: string,
  pstackDir?: string,
): Promise<string> {
  const trimmedPstack = pstackDir?.trim() ?? "";
  const pstackRoot =
    trimmedPstack === ""
      ? `"$HOME/.agent-board/pstack-t3/skills"`
      : `${quotedShellPath(trimmedPstack)}/skills`;
  const roots = [
    ...(projectRoot.startsWith("/") ? [`${shellQuote(projectRoot)}/.agents/skills`] : []),
    `"$HOME/.agents/skills"`,
    pstackRoot,
  ];
  const script = [
    `for root in ${roots.join(" ")}; do`,
    `  for file in "$root"/*/SKILL.md; do`,
    `    [ -f "$file" ] && [ -r "$file" ] || continue`,
    `    printf '\\036%s\\n' "$file"`,
    `    head -c 4096 -- "$file" | tr -d '\\036'`,
    `  done`,
    `done`,
    ``,
  ].join("\n");
  const result = await host.shell(script, { timeoutMs: 10_000 });
  if (result.exitCode !== 0) throw new Error(`Could not list agent skills: ${result.stderr}`);
  return result.stdout;
}
