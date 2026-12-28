import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import { planUsageWindows, windowLimitsModel } from "@t3tools/shared/usageLimits";

/** The quota a model draws on within one instance. `agy usage` meters Gemini and Claude/GPT ("3p") apart; other drivers meter the whole account. */
export type QuotaPool = "gemini" | "3p" | "account";

export function quotaPool(driver: string, slug: string): QuotaPool {
  if (driver !== "antigravity") return "account";
  const family = /^(gemini|claude|gpt)-/.exec(slug)?.[1];
  if (family === undefined) return "account";
  return family === "gemini" ? "gemini" : "3p";
}

/** Whether running on one pool can use up the other: always within the account, else only the same pool. */
export const poolsShare = (left: QuotaPool, right: QuotaPool) =>
  left === "account" || right === "account" || left === right;

export function activePlanWindows(
  driver: string,
  windows: ReadonlyArray<ServerProviderUsageWindow>,
): ReadonlyArray<ServerProviderUsageWindow> {
  const planned = planUsageWindows(driver, windows);
  const claudePlan =
    driver === "claudeAgent" && planned.some(({ id }) => id === "five_hour" || id === "seven_day");
  return claudePlan ? planned.filter(({ id }) => id !== "monthly_spend") : planned;
}

export function windowsForModel(
  driver: string,
  windows: ReadonlyArray<ServerProviderUsageWindow>,
  slug: string,
): ReadonlyArray<ServerProviderUsageWindow> {
  const pool = quotaPool(driver, slug);
  return activePlanWindows(driver, windows).filter((window) => {
    const windowPool = window.id.startsWith("gemini-")
      ? "gemini"
      : window.id.startsWith("3p-")
        ? "3p"
        : undefined;
    return (
      (window.modelIds === undefined || window.modelIds.includes(slug)) &&
      (window.providerIds === undefined || window.providerIds.includes(slug.split("/")[0] ?? "")) &&
      (driver !== "claudeAgent" || windowLimitsModel(window, slug)) &&
      (driver !== "opencode" || !window.id.startsWith("go_") || slug.startsWith("opencode-go/")) &&
      (windowPool === undefined || poolsShare(pool, windowPool))
    );
  });
}
