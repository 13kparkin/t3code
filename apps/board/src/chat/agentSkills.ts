import type { ServerProviderSkill } from "@t3tools/contracts/server";

export const AGENTS_SCOPE = ".agents";

const RECORD = "\u001e";
const PSTACK_PREFIX = "pstack-t3:";
const CONTROL_PATH_CHARS = /[\u0000-\u001f\u007f]/;
const VALID_SKILL_NAME = /^(?=.{1,64}$)(?:[\w.-]+:)?[\w.-]+$/;

export const normalizeSkillName = (name: string) => name.trim().toLowerCase().normalize("NFC");

export const normalizeSkillPath = (path: string) => path.replaceAll("\\", "/").replace(/\/+$/, "");

export function isSafeSkillPath(path: string): boolean {
  if (path === "" || CONTROL_PATH_CHARS.test(path)) return false;
  if (!path.startsWith("/") && !path.startsWith("~/")) return false;
  if (!path.endsWith("/SKILL.md")) return false;
  return !path.split(/[/\\]/).includes("..");
}

function isValidSkillName(candidate: string | undefined): candidate is string {
  return (
    candidate !== undefined &&
    candidate !== "." &&
    candidate !== ".." &&
    VALID_SKILL_NAME.test(candidate)
  );
}

function extractFrontmatter(content: string): string {
  const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!normalized.startsWith("---\n")) return "";
  const lines = normalized.slice(4).split("\n");
  const closeAt = lines.findIndex((line) => /^(?:---|\.\.\.)[ \t]*$/.test(line));
  if (closeAt === -1) return "";
  return lines.slice(0, closeAt).join("\n");
}

function parseFrontmatterBool(raw: string | undefined): boolean | undefined {
  if (raw === undefined) return undefined;
  const cleaned = raw
    .trim()
    .replace(/^["']|["']$/g, "")
    .trim()
    .toLowerCase();
  if (cleaned === "true") return true;
  if (cleaned === "false") return false;
  return undefined;
}

/** A front-matter field, with a `|` or `>` block's indented lines joined into one line. */
function field(head: string, name: string): string | undefined {
  if (head === "") return undefined;
  const lines = head.split("\n");
  const at = lines.findIndex((line) => line.startsWith(`${name}:`));
  if (at === -1) return undefined;
  const value = (lines[at] ?? "")
    .slice(name.length + 1)
    .trim()
    .replace(/^["']|["']$/g, "");
  if (!/^[|>][-+]?$/.test(value)) return value === "" ? undefined : value;
  const block: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (!/^\s+\S/.test(line)) break;
    block.push(line.trim());
  }
  return block.length === 0 ? undefined : block.join(" ");
}

export function parseSkillDocument(path: string, content: string): ServerProviderSkill | null {
  const trimmedPath = path.trim();
  if (!isSafeSkillPath(trimmedPath)) return null;
  const head = extractFrontmatter(content);
  const rawName = field(head, "name")?.trim();
  const parentName = normalizeSkillPath(trimmedPath).split("/").at(-2)?.trim();
  const name = isValidSkillName(rawName)
    ? rawName
    : isValidSkillName(parentName)
      ? parentName
      : null;
  if (name === null) return null;
  const description = field(head, "description");
  const userInvocable = parseFrontmatterBool(field(head, "user-invocable"));
  const disableModelInvocation = parseFrontmatterBool(field(head, "disable-model-invocation"));
  return {
    name,
    path: trimmedPath,
    scope: AGENTS_SCOPE,
    enabled: true,
    ...(description === undefined ? {} : { description }),
    ...(userInvocable === false ? { userInvocable: false } : {}),
    ...(disableModelInvocation === true ? { userInvocationOnly: true } : {}),
  };
}

export function parseAgentSkillRecords(listing: string): ReadonlyArray<ServerProviderSkill> {
  const skills: ServerProviderSkill[] = [];
  for (const record of listing.split(RECORD).slice(1)) {
    const newline = record.indexOf("\n");
    const path = (newline === -1 ? record : record.slice(0, newline)).trim();
    const head = newline === -1 ? "" : record.slice(newline + 1);
    const skill = parseSkillDocument(path, head);
    if (skill !== null) skills.push(skill);
  }
  return skills;
}

export function parseAgentSkills(listing: string): ReadonlyArray<ServerProviderSkill> {
  const byName = new Map<string, ServerProviderSkill>();
  for (const skill of parseAgentSkillRecords(listing)) {
    const key = normalizeSkillName(skill.name);
    if (!byName.has(key)) byName.set(key, skill);
  }
  return [...byName.values()];
}

const isAgentsDirSkill = (path: string) => normalizeSkillPath(path).includes("/.agents/skills/");

export function mergeSkills(
  provider: ReadonlyArray<ServerProviderSkill>,
  agents: ReadonlyArray<ServerProviderSkill>,
): ReadonlyArray<ServerProviderSkill> {
  if (agents.length === 0) return provider;
  const takenNames = new Set<string>();
  const takenPluginSuffixes = new Set<string>();
  const takenPaths = new Set<string>();
  for (const skill of provider) {
    const normalized = normalizeSkillName(skill.name);
    takenNames.add(normalized);
    if (normalized.startsWith(PSTACK_PREFIX)) {
      takenPluginSuffixes.add(normalized.slice(PSTACK_PREFIX.length));
    }
    takenPaths.add(normalizeSkillPath(skill.path));
  }
  return [
    ...provider,
    ...agents.filter((skill) => {
      const normalized = normalizeSkillName(skill.name);
      if (takenNames.has(normalized)) return false;
      if (takenPaths.has(normalizeSkillPath(skill.path))) return false;
      if (!isAgentsDirSkill(skill.path) && takenPluginSuffixes.has(normalized)) return false;
      return true;
    }),
  ];
}

/** What a picked `.agents` skill inserts, because non-Claude providers do not load plugin skills by name. */
export const agentSkillPrompt = (skill: ServerProviderSkill) =>
  `Read ${skill.path} in full and follow it as the ${skill.name} skill.`;
