import { agentsBaseId } from "./orchestratorInstanceId";

export const REGISTRY_FILE = "registry.md";

/** Call roles read recordings only this machine has and serve no ticket, so they stay here (operator, 2026-12-10). */
const LOCAL_ROLES = new Set(["call-notes", "call-router"]);

/** The cloud runs only Claude, and nothing falls back to local, so this is the whole rule. */
export const runsIn = (
  preferCloud: boolean,
  role: { readonly name: string; readonly driver: string | null },
): "cloud" | "local" =>
  preferCloud && role.driver === "claudeAgent" && !LOCAL_ROLES.has(role.name) ? "cloud" : "local";

const ROW = /^(\| `([^`]+)` \|.* \| `(\{[^`]*\})` \| (?:yes|no) \| `)(?:cloud|local)(` \|)$/;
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
  return registry
    .split("\n")
    .map((line) => {
      const [, head, name, target, tail] = ROW.exec(line) ?? [];
      if (head === undefined || name === undefined || target === undefined) return line;
      const instanceId = INSTANCE.exec(target)?.[1];
      const driver = instanceId === undefined ? null : (drivers[agentsBaseId(instanceId)] ?? null);
      return `${head}${runsIn(preferCloud, { name, driver })}${tail}`;
    })
    .join("\n");
}
