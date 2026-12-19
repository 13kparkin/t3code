import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import type { EnvironmentId } from "@t3tools/contracts";

import { failureText } from "../settings/failureText";

/** The refresh button is idle, waiting on the engine, or shows why the last refresh failed. */
export type RefreshState =
  | { readonly phase: "idle" }
  | { readonly phase: "refreshing" }
  | { readonly phase: "failed"; readonly message: string };

export const IDLE: RefreshState = { phase: "idle" };
export const REFRESHING: RefreshState = { phase: "refreshing" };

/** Runs one refresh and returns the state it ends in; concurrent calls share one engine request. */
export async function refreshLimits(
  environmentId: EnvironmentId | null,
  run: (environmentId: EnvironmentId) => Promise<AtomCommandResult<unknown, unknown>>,
): Promise<RefreshState> {
  if (environmentId === null) return IDLE;
  const result = await refreshUsageLimits(environmentId, () => run(environmentId));
  return result === undefined || result._tag === "Success"
    ? IDLE
    : { phase: "failed", message: failureText(result) };
}
