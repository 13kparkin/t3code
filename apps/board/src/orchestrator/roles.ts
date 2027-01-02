import {
  registryText,
  type ResolvedRole,
  type Role,
  type RoleContext,
  type RoleInstance,
  type RolePicks,
  type RoleTarget,
  resolveRoles,
  roleTargetProblem,
} from "./boardRoles";
import { ROLE_SPECS, rolesForBoard } from "./roleSpecs";

export {
  registryText,
  type ResolvedRole,
  type Role,
  type RoleContext,
  type RoleInstance,
  type RolePicks,
  type RoleTarget,
  resolveRoles,
  roleTargetProblem,
};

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

/** The registry with each role on its own model, before any instance is known. */
const DEFAULT_ROLES: ReadonlyArray<ResolvedRole> = rolesForBoard(ROLES, false).map((role) => ({
  ...role,
  source: "built-in",
  target: { model: role.model.slug, options: { effort: role.model.effort } },
  driver: null,
  note: null,
}));

const useFor = (role: Role) =>
  (role.description.split(/(?<=\.)\s/)[0] ?? role.description).replaceAll("|", "\\|");

/** The roles without their targets, which the orchestrator reads from `roles/registry.md`. */
export function rolesTable(roles: ReadonlyArray<Role>): string {
  return [
    "| Role | Use for | `role` | `isolation` | Read-only |",
    "| --- | --- | --- | --- | --- |",
    ...rolesForBoard(roles, false).map(
      (role) =>
        `| \`${role.name}\` | ${useFor(role)} | \`${role.t3Role}\` | \`${role.isolation}\` | ${role.readOnly ? "yes" : "no"} |`,
    ),
  ].join("\n");
}

/** The registry a new board starts with, until the app knows its provider. */
export const REGISTRY_TEXT = registryText(DEFAULT_ROLES, false);
