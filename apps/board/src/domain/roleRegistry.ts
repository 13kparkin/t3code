import { agentsBaseId } from "./orchestratorInstanceId";

export const REGISTRY_FILE = "registry.md";
export const SUPERVISOR_ROLE = "supervisor";

/** Call roles read local recordings and supervisors coordinate locally, so they never move to cloud. */
const LOCAL_ROLES = new Set(["call-notes", "call-router", SUPERVISOR_ROLE]);

export const CLOUD_CAPABLE_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent", "antigravity"]);

export const isCloudCapableDriver = (driver: string | null): boolean =>
  driver !== null && CLOUD_CAPABLE_DRIVERS.has(driver);

export interface WaitCapableCandidate {
  readonly instanceId: string;
  readonly driver: string | null;
  readonly unavailable: string | null;
  readonly signIn: string;
  readonly offered: ReadonlyArray<string>;
}

/** Picks a wait-capable (Claude or Antigravity) default target when a role needs background wait. */
export function pickWaitCapableDefault(
  candidates: ReadonlyArray<WaitCapableCandidate>,
  preferred: { readonly slug: string; readonly effort: string },
): {
  readonly instanceId: string;
  readonly driver: string | null;
  readonly slug: string;
  readonly effort: string | undefined;
} | null {
  const usable = candidates.filter(
    (entry) =>
      isCloudCapableDriver(entry.driver) &&
      entry.unavailable === null &&
      entry.signIn !== "signed-out" &&
      entry.offered.length > 0,
  );
  const chosen =
    usable.find(
      (entry) => entry.driver === "claudeAgent" && entry.offered.includes(preferred.slug),
    ) ??
    usable.find((entry) => entry.driver === "claudeAgent") ??
    usable.find((entry) => entry.driver === "antigravity");
  if (chosen === undefined) return null;
  const slug = chosen.offered.includes(preferred.slug)
    ? preferred.slug
    : chosen.offered.includes("gemini-4-neon")
      ? "gemini-4-neon"
      : chosen.offered[0]!;
  const effort =
    slug === preferred.slug ? preferred.effort : slug === "gemini-4-neon" ? "high" : undefined;
  return { instanceId: chosen.instanceId, driver: chosen.driver, slug, effort };
}

export const cannotOrchestrateCloud = (driver: string | null): boolean =>
  driver !== null && !isCloudCapableDriver(driver);

export const NEEDS_CLOUD_ORCHESTRATOR = "Needs a Claude or Antigravity orchestrator";

export const runsIn = (
  preferCloud: boolean,
  role: { readonly name: string; readonly driver: string | null },
): "cloud" | "local" =>
  preferCloud && isCloudCapableDriver(role.driver) && !LOCAL_ROLES.has(role.name)
    ? "cloud"
    : "local";

const ROW = /^(\| `([^`]+)` \|.* \| `(\{[^`]*\})` \| (?:yes|no) \| `)(?:cloud|local)(` \|)$/;
const COMPLEXITY_ROW =
  /^\| `([^`]+)` \| ((?:BLOCKED )?`\{[^`]*\}`)(?: \(runs=(?:cloud|local)\))? \| ((?:BLOCKED )?`\{[^`]*\}`)(?: \(runs=(?:cloud|local)\))? \| ((?:BLOCKED )?`\{[^`]*\}`)(?: \(runs=(?:cloud|local)\))? (\| `[^|]+` \| .* \|)$/;
const TICKET_OVERRIDE_ROW =
  /^(\| `[^`]+` \| `([^`]+)` \| `(\{[^`]*\})` \| `)(?:cloud|local)(` \|.*)$/;
const INSTANCE = /"providerInstanceId":"([^"]*)"/;

/**
 * The registry with each row's `Runs` set for `preferCloud`, every other character kept. A row's
 * driver is its target's instance (a Claude row names its agents copy), looked up in `drivers`, the
 * engine's driver by instance id. It lets a client that cannot resolve roles flip the switch.
 */
export function withRuns(
  registry: string,
  preferCloud: boolean,
  drivers: Readonly<Record<string, string>>,
): string {
  const runFor = (name: string, target: string) => {
    const instanceId = INSTANCE.exec(target)?.[1];
    const driver = instanceId === undefined ? null : (drivers[agentsBaseId(instanceId)] ?? null);
    return runsIn(preferCloud, { name, driver });
  };
  return registry
    .split("\n")
    .map((line) => {
      const [, head, name, target, tail] = ROW.exec(line) ?? [];
      if (head !== undefined && name !== undefined && target !== undefined) {
        return `${head}${runFor(name, target)}${tail}`;
      }
      const complexity = COMPLEXITY_ROW.exec(line);
      if (
        complexity?.[1] !== undefined &&
        complexity[2] !== undefined &&
        complexity[3] !== undefined &&
        complexity[4] !== undefined &&
        complexity[5] !== undefined
      ) {
        const [, roleName, simple, standard, hard, rest] = complexity;
        const stdRuns = runFor(roleName, standard);
        const annotate = (cell: string) => {
          const runs = runFor(roleName, cell);
          return runs === stdRuns ? cell : `${cell} (runs=${runs})`;
        };
        return `| \`${roleName}\` | ${annotate(simple)} | ${standard} | ${annotate(hard)} ${rest}`;
      }
      const override = TICKET_OVERRIDE_ROW.exec(line);
      if (override?.[1] !== undefined && override[2] !== undefined && override[3] !== undefined) {
        return `${override[1]}${runFor(override[2], override[3])}${override[4]}`;
      }
      return line;
    })
    .join("\n");
}
