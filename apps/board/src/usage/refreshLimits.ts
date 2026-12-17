import { type AtomCommandResult, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import type { EnvironmentId } from "@t3tools/contracts";
import type { AtomRegistry } from "effect/reactivity";

import { failureText } from "../settings/failureText";
import { serverEnvironment } from "../state/server";

/** The refresh button is idle, waiting on the engine, or shows why the last refresh failed. */
export type RefreshState =
  | { readonly phase: "idle" }
  | { readonly phase: "refreshing" }
  | { readonly phase: "failed"; readonly message: string };

export const IDLE: RefreshState = { phase: "idle" };
export const REFRESHING: RefreshState = { phase: "refreshing" };

/** Asks the engine to probe every enabled provider's usage limits again, not to serve its cache. */
export const limitsCommand =
  (registry: AtomRegistry.AtomRegistry) => (environmentId: EnvironmentId) =>
    runAtomCommand(
      registry,
      serverEnvironment.refreshProviders,
      { environmentId, input: { limitsOnly: true, fresh: true } },
      { reportFailure: false },
    );

/** Runs one refresh and returns the state it ends in; concurrent calls share one engine request. */
export async function refreshLimits(
  environmentId: EnvironmentId | null,
  run: (environmentId: EnvironmentId) => Promise<AtomCommandResult<unknown, unknown>>,
): Promise<RefreshState> {
  if (environmentId === null) return IDLE;
  try {
    const result = await refreshUsageLimits(environmentId, () => run(environmentId));
    return result === undefined || result._tag === "Success"
      ? IDLE
      : { phase: "failed", message: failureText(result) };
  } catch (error) {
    return { phase: "failed", message: error instanceof Error ? error.message : String(error) };
  }
}
