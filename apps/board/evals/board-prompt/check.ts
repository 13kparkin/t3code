import { BUILDERS_MESSAGE } from "../../src/domain/board";
import { MOVED_MESSAGE, UNKNOWN_MESSAGE } from "../../src/domain/cloudWatch";
import { CI_LOCAL_FILE, README_CHECK, SMOKE_FILE } from "../../src/domain/readiness";

/** Messages the app sends the orchestrator, which the rules must name so it knows what to do. */
const APP_MESSAGES = [BUILDERS_MESSAGE, MOVED_MESSAGE, UNKNOWN_MESSAGE];

export interface PromptInput {
  readonly roleNames: ReadonlyArray<string>;
  /** The file names in `roles/`. */
  readonly roleFiles: ReadonlySet<string>;
  /** The orchestrator's rules and a board's facts, as rendered. */
  readonly prompt: string;
}

const EVIDENCE: ReadonlyArray<{ condition: string; looksLike: RegExp; file: string | RegExp }> = [
  { condition: "ci_green", looksLike: /\bci\b/, file: CI_LOCAL_FILE },
  { condition: "smoke_named", looksLike: /smoke/, file: SMOKE_FILE },
  { condition: "readmes_pass", looksLike: /readme/, file: README_CHECK },
];

const backticked = (text: string) =>
  [...text.matchAll(/`([^`\s]+)`/g)].map((match) => match[1] ?? "");

/** What is wrong with the prompt, one line each, or nothing when it passes. */
export function checkPrompt({ roleNames, roleFiles, prompt }: PromptInput): string[] {
  const problems = new Set<string>();
  for (const name of roleNames) {
    if (!roleFiles.has(`${name}.md`)) problems.add(`role ${name} has no file roles/${name}.md`);
  }
  for (const [, name] of prompt.matchAll(/\broles\/([a-z0-9-]+)\.md/g)) {
    if (!roleFiles.has(`${name}.md`)) {
      problems.add(`the prompt names roles/${name}.md, which roles/ does not have`);
    }
  }
  const names = backticked(prompt);
  for (const { condition, looksLike, file } of EVIDENCE) {
    const reads = (name: string) => (file instanceof RegExp ? file.test(name) : name === file);
    const label = file instanceof RegExp ? `a name matching ${file}` : file;
    const line = new RegExp(`^- \`${condition}\`:(.*)$`, "m").exec(prompt)?.[1] ?? "";
    if (!backticked(line).some(reads))
      problems.add(`\`${condition}\` names no file the gate reads (${label})`);
    for (const name of names) {
      if (name.endsWith(".txt") && looksLike.test(name) && !reads(name)) {
        problems.add(`the prompt names ${name}, but the gate reads ${label}`);
      }
    }
  }
  for (const message of APP_MESSAGES) {
    if (!prompt.includes(`\`${message}`)) {
      problems.add(`the prompt never names the app's \`${message}\` message`);
    }
  }
  return [...problems];
}
