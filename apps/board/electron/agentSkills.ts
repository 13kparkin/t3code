import { type LinuxHost, shellQuote } from "./wslEngine";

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
      : `${shellQuote(trimmedPstack.replace(/\/+$/, ""))}/skills`;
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
    `    head -c 4096 "$file"`,
    `  done`,
    `done`,
    ``,
  ].join("\n");
  const result = await host.shell(script, { timeoutMs: 10_000 });
  return result.exitCode === 0 ? result.stdout : "";
}
