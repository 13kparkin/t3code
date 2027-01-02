import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";

import { type Board, type RoleOverride } from "../domain/board";
import { agentsInstanceId, baseInstanceId } from "../domain/orchestratorInstanceId";
import { isCloudCapableDriver, pickWaitCapableDefault, runsIn } from "../domain/roleRegistry";
import { defaultPick, pickableInstances } from "../providers/providers";
import { limitHits, type RunEvidence, withLimitHits } from "../usage/limitHits";
import { formatReset } from "../usage/usage";
import {
  ROLE_SPECS,
  rolesForBoard,
  type RoleSpec,
  SUPERVISOR_DESCRIPTION,
  SUPERVISOR_ROLE,
} from "./roleSpecs";

export { rolesForBoard, SUPERVISOR_ROLE };

export interface Role extends RoleSpec {
  /** One line, from the role file's front matter. */
  readonly description: string;
  readonly file: string;
}

export interface RoleTarget {
  /** The instance the child runs on. It names the picked instance, never the orchestrator instance, which would give the child the orchestrator's rules. */
  readonly providerInstanceId?: string;
  /** Left out when the child takes the orchestrator's model. */
  readonly model?: string;
  /** The effort, under the option id the model's provider takes it as. */
  readonly options?: Readonly<Record<string, string>>;
}

export interface ResolvedRole extends Role {
  readonly target: RoleTarget;
  /** The driver of the instance the role runs on, or null before any instance is known. */
  readonly driver: string | null;
  readonly source: "board" | "all-boards" | "built-in";
  /** Why a pick cannot run now, or why a built-in role uses the orchestrator's model; null when neither. */
  readonly note: string | null;
}

/** The parts of a provider instance a role target is resolved against. */
export interface RoleInstance {
  readonly instanceId: string;
  readonly name: string;
  readonly signIn: string;
  readonly unavailable: string | null;
  readonly offered: ReadonlyArray<string>;
  readonly models: ReadonlyArray<{
    readonly slug: string;
    readonly effort: {
      readonly id: string;
      readonly choices: ReadonlyArray<{ readonly id: string }>;
    } | null;
    readonly usageOut: { readonly resetsAt: string | null } | null;
  }>;
}

export interface RoleContext {
  /** Every instance the user can pick, as the picker lists it. */
  readonly instances: ReadonlyArray<RoleInstance>;
  /** Every instance the engine reports, turned off ones too, by id: its driver. */
  readonly drivers: Readonly<Record<string, string>>;
  /** The board's own instance: its orchestrator's, or the default pick before it has one. */
  readonly boardInstanceId: string | null;
  readonly nowMs: number;
}

/** The picks over the roles' own models, by role. A board's pick wins over the all-boards pick. */
export interface RolePicks {
  readonly board?: Readonly<Record<string, RoleOverride>> | undefined;
  readonly allBoards?: Readonly<Record<string, RoleOverride>> | undefined;
}

const NO_PROVIDER = "No provider is running to check the model against.";

/** What a board's roles resolve against: its orchestrator's instance, or the default pick before it has one. */
export function roleContext(
  providers: ReadonlyArray<ServerProvider>,
  threads: ReadonlyArray<RunEvidence & Pick<OrchestrationV2ThreadShell, "id">> | undefined,
  orchestratorThreadId: string | null,
) {
  const nowMs = Date.now();
  const instances = withLimitHits(
    pickableInstances(providers, nowMs),
    limitHits(providers, threads ?? [], nowMs),
  );
  const thread = threads?.find((shell) => shell.id === orchestratorThreadId);
  const id =
    thread === undefined
      ? defaultPick(instances).value.instanceId
      : baseInstanceId(thread.modelSelection.instanceId);
  const drivers = Object.fromEntries(providers.map((entry) => [entry.instanceId, entry.driver]));
  return { instances, drivers, boardInstanceId: id || null, nowMs };
}

function isActiveUsageOut(
  out: { readonly resetsAt: string | null } | null | undefined,
  nowMs: number,
): out is { readonly resetsAt: string | null } {
  if (out == null) return false;
  if (out.resetsAt === null) return true;
  const resetMs = Date.parse(out.resetsAt);
  return Number.isNaN(resetMs) || resetMs > nowMs;
}

function structuralProblem(
  instance: RoleInstance | undefined,
  instanceId: string,
  model: string,
): string | null {
  if (instance === undefined) return `${instanceId} is not on.`;
  if (instance.unavailable !== null) return `${instance.name}: ${instance.unavailable}`;
  if (instance.signIn === "signed-out") return `${instance.name} is signed out.`;
  return instance.offered.includes(model) ? null : `${instanceId} does not offer ${model}.`;
}

function runProblem(
  instance: RoleInstance | undefined,
  instanceId: string,
  model: string,
  nowMs: number,
): string | null {
  const structural = structuralProblem(instance, instanceId, model);
  if (structural !== null) return structural;
  const out = instance?.models.find((entry) => entry.slug === model)?.usageOut;
  if (isActiveUsageOut(out, nowMs)) {
    const reset = out.resetsAt === null ? "" : `, resets in ${formatReset(out.resetsAt, nowMs)}`;
    return `${instance?.name ?? instanceId} usage has run out${reset}.`;
  }
  return null;
}

// A Claude row names its agents copy even while the instance is off, so it never loses the ask rule.
const childInstanceId = (context: RoleContext, instanceId: string) =>
  context.drivers[instanceId] === "claudeAgent" ? agentsInstanceId(instanceId) : instanceId;

function targetOn(
  context: RoleContext,
  instanceId: string,
  model: string,
  effort: string | undefined,
): RoleTarget {
  const control = context.instances
    .find((entry) => entry.instanceId === instanceId)
    ?.models.find((entry) => entry.slug === model)?.effort;
  return {
    providerInstanceId: childInstanceId(context, instanceId),
    model,
    ...(effort === undefined || control == null ? {} : { options: { [control.id]: effort } }),
  };
}

/**
 * Each role's target: this board's pick, else the all-boards pick, else the role's own model on the
 * board's instance. A pick is kept as picked even when it cannot run now, with the reason as its
 * note. A role's own model the board's instance does not offer falls back to the orchestrator's model.
 */
export function resolveRoles(
  roles: ReadonlyArray<Role>,
  picks: RolePicks,
  context: RoleContext,
): ReadonlyArray<ResolvedRole> {
  const find = (id: string | null) => context.instances.find((entry) => entry.instanceId === id);
  return roles.map((role): ResolvedRole => {
    const own = picks.board?.[role.name];
    const pick = own ?? picks.allBoards?.[role.name];
    if (pick !== undefined) {
      const source = own === undefined ? "all-boards" : "board";
      const id = pick.instanceId ?? context.boardInstanceId;
      if (id === null) return { ...role, source, target: {}, driver: null, note: NO_PROVIDER };
      const instance = find(id);
      return {
        ...role,
        source,
        target: targetOn(context, id, pick.model, pick.effort),
        driver: context.drivers[id] ?? null,
        note: runProblem(instance, id, pick.model, context.nowMs),
      };
    }
    const id = context.boardInstanceId;
    const instance = find(id);
    const driver = id === null ? null : (context.drivers[id] ?? null);
    if (role.name === SUPERVISOR_ROLE && !isCloudCapableDriver(driver)) {
      const picked = pickWaitCapableDefault(
        context.instances.map((entry) => ({
          ...entry,
          driver: context.drivers[entry.instanceId] ?? null,
        })),
        role.model,
      );
      if (picked !== null) {
        return {
          ...role,
          source: "built-in",
          target: targetOn(context, picked.instanceId, picked.slug, picked.effort),
          driver: picked.driver,
          note: null,
        };
      }
      return {
        ...role,
        source: "built-in",
        target: id === null ? {} : { providerInstanceId: childInstanceId(context, id) },
        driver,
        note: `${id ?? "This provider"} cannot hold a background wait; pick a Claude or Antigravity target for supervisor`,
      };
    }
    if (id !== null && instance?.offered.includes(role.model.slug) === true) {
      return {
        ...role,
        source: "built-in",
        target: targetOn(context, id, role.model.slug, role.model.effort),
        driver,
        note: null,
      };
    }
    return {
      ...role,
      source: "built-in",
      target: id === null ? {} : { providerInstanceId: childInstanceId(context, id) },
      driver,
      note: `${role.model.slug} is not offered by ${id ?? "any provider"}, so it uses the orchestrator's model`,
    };
  });
}

const useFor = (role: Role) =>
  (role.description.split(/(?<=\.)\s/)[0] ?? role.description).replaceAll("|", "\\|");

function targetsTable(roles: ReadonlyArray<ResolvedRole>, preferCloud: boolean): string {
  const rows = roles.map(
    (role) =>
      `| \`${role.name}\` | ${useFor(role)} | \`${role.t3Role}\` | \`${role.isolation}\` | \`${JSON.stringify(role.target)}\` | ${role.readOnly ? "yes" : "no"} | \`${runsIn(preferCloud, role)}\` |`,
  );
  const notes = roles.flatMap((role) =>
    role.note === null ? [] : [`- \`${role.name}\`: ${role.note.replace(/\.?$/, ".")}`],
  );
  return [
    "| Role | Use for | `role` | `isolation` | `target` | Read-only | Runs |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    ...(notes.length > 0 ? ["", ...notes] : []),
  ].join("\n");
}

/** The registry written into the board's `roles/` folder, the one place an agent reads a role's target. */
export const registryText = (
  roles: ReadonlyArray<ResolvedRole>,
  preferCloud: boolean,
  supervisors = false,
) => {
  const visible = rolesForBoard(roles, supervisors);
  const runsRule = supervisors
    ? "- `Runs` says where the role runs. The orchestrator and a `supervisor` start a `cloud` row as a cloud run, never with `delegate_task`. Any other agent starts only `local` rows, and names a `cloud` child it needs in its final reply instead."
    : "- `Runs` says where the role runs. The orchestrator starts a `cloud` row as a cloud run, never with `delegate_task`. Any other agent starts only `local` rows, and names a `cloud` child it needs in its final reply instead.";
  return `# Role registry

The app writes this file whenever the user changes a role, and replaces any edit. Start a child only as a role below, with \`delegate_task\`, and only when a skill step you run names one.
- Read this file again right before each call. \`role\`, \`isolation\`, and \`target\`: copy the row as written. \`title\`: \`[<ticket key>] <role>\`. \`task\`: start with \`Read <this folder>/<role>.md and act as that role.\`
- A target with no \`model\` runs the child on your model. A note below that says a role uses the orchestrator's model explains such a row.
- Any other note below means the user's pick for that role cannot run now. Copy the row anyway. If \`delegate_task\` refuses it, or the child fails on usage or quota, never switch its provider or model. Put the blocker in your final reply.
- A \`providerInstanceId\` that does not start with \`board-agents-\` loads no plugin. Name the pstack-t3 folder in that child's task. It is the entry of \`printenv CLAUDE_CODE_PLUGIN_DIRS\` that holds \`skills/pstack-t3/SKILL.md\`, or the folder your own task names.
${runsRule}
- A skill step may name a pstack role, such as \`watcher\`, \`explorer\`, or \`researcher\`, or no role. Map it with the Role map in \`skills/pstack-t3/SKILL.md\` under the entry of \`printenv CLAUDE_CODE_PLUGIN_DIRS\` that holds it, or, when that variable is unset, the pstack-t3 folder your task names.

${targetsTable(visible, preferCloud)}
`;
};

export function instanceTargetProblem(
  instanceId: string,
  model: string,
  effort: string | undefined,
  context: RoleContext,
): string | null {
  const instance = context.instances.find((entry) => entry.instanceId === instanceId);
  if (instance === undefined) {
    return `${instanceId} is not on. Instances on: ${context.instances.map((entry) => entry.instanceId).join(", ") || "none"}.`;
  }
  const problem = structuralProblem(instance, instanceId, model);
  if (problem !== null) return problem;
  if (effort === undefined) return null;
  const choices =
    instance.models
      .find((entry) => entry.slug === model)
      ?.effort?.choices.map((choice) => choice.id) ?? [];
  return choices.includes(effort)
    ? null
    : `${model} has no effort ${effort}. Pick one of ${choices.join(", ") || "none"}.`;
}

/** Why `role` cannot run on this pick, or null when it can. A null pick, the role's inherited target, needs only a known role. */
export function roleTargetProblem(
  role: string,
  pick: RoleOverride | null,
  context: RoleContext,
): string | null {
  if (!ROLE_SPECS.some((entry) => entry.name === role))
    return `${role} is not a role in the registry.`;
  if (pick === null) return null;
  const id = pick.instanceId ?? context.boardInstanceId;
  if (id === null) return NO_PROVIDER;
  return instanceTargetProblem(id, pick.model, pick.effort, context);
}

const REGISTRY_DESCRIPTION_ROW = /^\| `([^`]+)` \| ((?:\\.|[^|])+) \|/;

/** Reads the existing "Use for" descriptions from a board's `roles/registry.md`. */
export function parseRegistryDescriptions(markdown: string | null): ReadonlyMap<string, string> {
  const descriptions = new Map<string, string>();
  if (markdown === null) return descriptions;
  for (const line of markdown.split("\n")) {
    if (line.startsWith("## ")) break;
    const match = REGISTRY_DESCRIPTION_ROW.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined && !descriptions.has(match[1])) {
      descriptions.set(match[1], match[2].trim().replaceAll("\\|", "|"));
    }
  }
  return descriptions;
}

/** Metro-safe roles list using descriptions parsed from an existing registry markdown file. */
export const rolesWithDescriptions = (
  descriptions: ReadonlyMap<string, string>,
): ReadonlyArray<Role> =>
  ROLE_SPECS.map((role) => ({
    ...role,
    file: `${role.name}.md`,
    description:
      descriptions.get(role.name) ??
      (role.name === SUPERVISOR_ROLE ? SUPERVISOR_DESCRIPTION : role.name),
  }));

/** Resolves and renders a board's `roles/registry.md` without Vite `?raw` imports. */
export function boardRegistryText(
  board: Pick<
    Board,
    "roleTargets" | "roleDefaults" | "preferCloud" | "cloudBuilderCap" | "supervisors"
  >,
  context: RoleContext,
  roles: ReadonlyArray<Role>,
): string {
  const supervisors = board.supervisors === true;
  const resolved = resolveRoles(
    rolesForBoard(roles, supervisors),
    { board: board.roleTargets, allBoards: board.roleDefaults },
    context,
  );
  return registryText(resolved, board.preferCloud ?? false, supervisors);
}
