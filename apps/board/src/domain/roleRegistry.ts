import { agentsBaseId } from "./orchestratorInstanceId";

export const REGISTRY_FILE = "registry.md";

/** Call roles read recordings only this machine has and serve no ticket, so they stay here (operator, 2026-12-10). */
const LOCAL_ROLES = new Set(["call-notes", "call-router"]);

export const CLOUD_CAPABLE_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent", "antigravity"]);

export const isCloudCapableDriver = (driver: string | null): boolean =>
  driver !== null && CLOUD_CAPABLE_DRIVERS.has(driver);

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
