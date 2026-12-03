import type { RoleOverride } from "../domain/board";
import { ROLE_SPECS, type RoleSpec } from "./roleSpecs";

export interface Role extends RoleSpec {
  /** One line, from the role file's front matter. */
  readonly description: string;
  readonly file: string;
}

const ROLE_SOURCES = import.meta.glob<string>("../../roles/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** The role files, by file name. */
export const roleFiles: ReadonlyMap<string, string> = new Map(
  Object.entries(ROLE_SOURCES).map(([path, text]) => [path.slice(path.lastIndexOf("/") + 1), text]),
);

function descriptionOf(name: string): string {
  const text = roleFiles.get(`${name}.md`);
  if (text === undefined) throw new Error(`role ${name} has no file roles/${name}.md`);
  const line = text.split("\n").find((entry) => entry.startsWith("description:"));
  if (line === undefined) throw new Error(`${name}.md has no description in its front matter`);
  return JSON.parse(line.slice("description:".length).trim());
}

export const ROLES: ReadonlyArray<Role> = ROLE_SPECS.map((role) => ({
  ...role,
  file: `${role.name}.md`,
  description: descriptionOf(role.name),
}));

export interface RoleTarget {
  /** The instance the child runs on. It names the picked instance, never the orchestrator instance, which would give the child the orchestrator's rules. */
  readonly providerInstanceId?: string;
  /** Left out when the child takes the orchestrator's model. */
  readonly model?: string;
  readonly effort?: string;
}

export interface ResolvedRole extends Role {
  readonly target: RoleTarget;
  /** Why the role does not use its own model, or null. */
  readonly fallback: string | null;
}

export interface OrchestratorModel {
  readonly instanceId: string;
  /** The slugs the orchestrator's instance offers. */
  readonly offered: ReadonlyArray<string>;
}

/**
 * Each role keeps its Claude model when the orchestrator's instance offers it. A Claude model the
 * instance does not offer falls back to the orchestrator's model. Every target names the picked instance.
 */
export function resolveRoles(
  roles: ReadonlyArray<Role>,
  orchestrator: OrchestratorModel,
): ReadonlyArray<ResolvedRole> {
  return roles.map((role): ResolvedRole => {
    const inherited = { providerInstanceId: orchestrator.instanceId };
    if (!orchestrator.offered.includes(role.model.slug)) {
      return {
        ...role,
        target: inherited,
        fallback: `${role.model.slug} is not offered by ${orchestrator.instanceId}, so it uses the orchestrator's model`,
      };
    }
    return {
      ...role,
      target: {
        providerInstanceId: orchestrator.instanceId,
        model: role.model.slug,
        effort: role.model.effort,
      },
      fallback: null,
    };
  });
}

/** The registry with each role on its own model, before any instance is known. */
export const DEFAULT_ROLES: ReadonlyArray<ResolvedRole> = ROLES.map((role) => ({
  ...role,
  target: { model: role.model.slug, effort: role.model.effort },
  fallback: null,
}));

function targetText({ target }: ResolvedRole): string {
  const parts = [
    ...(target.providerInstanceId === undefined
      ? []
      : [`"providerInstanceId":"${target.providerInstanceId}"`]),
    ...(target.model === undefined ? [] : [`"model":"${target.model}"`]),
    ...(target.effort === undefined ? [] : [`"options":{"effort":"${target.effort}"}`]),
  ];
  return `\`{${parts.join(",")}}\``;
}

export function rolesTable(roles: ReadonlyArray<ResolvedRole>): string {
  const rows = roles.map(
    (role) =>
      `| \`${role.name}\` | ${(role.description.split(/(?<=\.)\s/)[0] ?? role.description).replaceAll("|", "\\|")} | \`${role.t3Role}\` | \`${role.isolation}\` | ${targetText(role)} | ${role.readOnly ? "yes" : "no"} |`,
  );
  const notes = roles.flatMap((role) => (role.fallback === null ? [] : [`- ${role.fallback}.`]));
  return [
    "| Role | Use for | `role` | `isolation` | `target` | Read-only |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows,
    ...(notes.length > 0 ? ["", ...notes] : []),
  ].join("\n");
}

export const REGISTRY_FILE = "registry.md";

/** The registry written into the board's `roles/` folder, for agents that start their own children. */
export const REGISTRY_TEXT = `# Role registry

The app writes this file. Start a child only as a role below, with \`delegate_task\`, and only when a skill step you run names one.
- \`role\`, \`isolation\`, and \`target\`: copy the row. \`title\`: \`[<ticket key>] <role>\`. \`task\`: start with \`Read <this folder>/<role>.md and act as that role.\`
- Before each call, read \`board.json\` in the folder above this one again. If \`roleTargets.<role>\` is there, its \`model\` and \`effort\` replace the row's.
- A target names no instance, so the child runs on yours. If \`delegate_task\` refuses the model, start the child with no \`model\`, which runs it on your model.
- A skill step may name a pstack role, such as \`watcher\`, \`explorer\`, or \`researcher\`, or no role. Map it with the Role map in \`skills/pstack-t3/SKILL.md\` under the entry of \`printenv CLAUDE_CODE_PLUGIN_DIRS\` that holds it, or, when that variable is unset, the pstack-t3 folder your task names.

${rolesTable(DEFAULT_ROLES)}
`;

/** The parts of a provider instance a role target is checked against. A picker's instance fits it. */
export interface RoleInstance {
  readonly instanceId: string;
  readonly offered: ReadonlyArray<string>;
  readonly models: ReadonlyArray<{
    readonly slug: string;
    readonly effort: { readonly choices: ReadonlyArray<{ readonly id: string }> } | null;
  }>;
}

/** Why `role` cannot run on this model and effort, or null when it can. A null pick, the registry's default, needs only a known role. */
export function roleTargetProblem(
  role: string,
  pick: RoleOverride | null,
  instance: RoleInstance | null,
): string | null {
  if (!ROLES.some((entry) => entry.name === role)) return `${role} is not a role in the registry.`;
  if (pick === null) return null;
  if (instance === null) return "No provider is running to check the model against.";
  if (!instance.offered.includes(pick.model)) {
    return `${instance.instanceId} does not offer ${pick.model}.`;
  }
  if (pick.effort === undefined) return null;
  const choices =
    instance.models
      .find((model) => model.slug === pick.model)
      ?.effort?.choices.map((choice) => choice.id) ?? [];
  return choices.includes(pick.effort)
    ? null
    : `${pick.model} has no effort ${pick.effort}. Pick one of ${choices.join(", ") || "none"}.`;
}
