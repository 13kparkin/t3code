import type { ServerProvider } from "@t3tools/contracts";

import {
  computeWindowPace,
  HARD_LIMIT_PERCENT,
  type PaceReading,
  type RoutingCandidateInstance,
} from "../domain/routing";
import type { RoleInstance } from "../orchestrator/boardRoles";

const UNKNOWN_PACE: PaceReading = {
  worstUsedPercent: null,
  paceDelta: null,
  nearLimit: false,
  resetsAt: null,
  summary: "usage unknown",
};

function isExpiredWindow(resetsAt: string | null | undefined, nowMs: number): boolean {
  if (!resetsAt) return false;
  const resetMs = Date.parse(resetsAt);
  return !Number.isNaN(resetMs) && resetMs <= nowMs;
}

function summarizeWindows(
  windows: ReadonlyArray<{
    readonly usedPercent: number;
    readonly resetsAt?: string | undefined;
    readonly windowDurationMins?: number | undefined;
  }>,
  nowMs: number,
): PaceReading {
  const active = windows.filter((window) => !isExpiredWindow(window.resetsAt, nowMs));
  if (active.length === 0) return UNKNOWN_PACE;
  let worstUsed: number | null = null;
  let worstDelta: number | null = null;
  let worstSummary = "usage unknown";
  let earliestReset: string | null = null;
  let nearLimit = false;

  for (const window of active) {
    const used = Math.round(window.usedPercent);
    if (used >= HARD_LIMIT_PERCENT) nearLimit = true;
    if (window.resetsAt !== undefined) {
      if (earliestReset === null || window.resetsAt < earliestReset) {
        earliestReset = window.resetsAt;
      }
    }
    const pace = computeWindowPace(window, nowMs);
    if (worstUsed === null || used > worstUsed) {
      worstUsed = used;
    }
    if (pace !== null) {
      if (worstDelta === null || pace.deltaPercent > worstDelta) {
        worstDelta = pace.deltaPercent;
        worstSummary = `${used}% vs ${pace.pacePercent}% pace`;
      }
    } else if (worstDelta === null) {
      worstSummary = `${used}% used`;
    }
  }

  return {
    worstUsedPercent: worstUsed,
    paceDelta: worstDelta,
    nearLimit,
    resetsAt: earliestReset,
    summary: worstSummary,
  };
}

export function buildCandidateInstances(
  instances: ReadonlyArray<RoleInstance>,
  providers: ReadonlyArray<ServerProvider>,
  drivers: Readonly<Record<string, string>>,
  nowMs: number,
): ReadonlyArray<RoutingCandidateInstance> {
  const providerById = new Map<string, ServerProvider>(
    providers.map((provider) => [provider.instanceId, provider]),
  );

  return instances.map((instance): RoutingCandidateInstance => {
    const provider = providerById.get(instance.instanceId);
    const windows = provider?.usageLimits?.windows ?? [];
    const sharedWindows = windows.filter((window) => window.modelIds === undefined);
    const instancePace = summarizeWindows(
      sharedWindows.length > 0 ? sharedWindows : windows,
      nowMs,
    );

    const paceByModel: Record<string, PaceReading> = {};
    for (const slug of instance.offered) {
      const modelMeta = instance.models.find((model) => model.slug === slug);
      const covering = windows.filter(
        (window) => window.modelIds === undefined || window.modelIds.includes(slug),
      );
      const pace = summarizeWindows(covering, nowMs);
      const hasActiveUsageOut =
        modelMeta?.usageOut != null && !isExpiredWindow(modelMeta.usageOut.resetsAt, nowMs);
      paceByModel[slug] = hasActiveUsageOut
        ? {
            ...pace,
            worstUsedPercent: Math.max(pace.worstUsedPercent ?? 0, 100),
            nearLimit: true,
            resetsAt: modelMeta.usageOut?.resetsAt ?? pace.resetsAt,
            summary: "usage out (100%)",
          }
        : pace;
    }

    return {
      ...instance,
      driver: drivers[instance.instanceId] ?? "",
      paceByModel,
      instancePaceDelta: instancePace.paceDelta,
      instanceWorstUsedPercent: instancePace.worstUsedPercent,
    };
  });
}

export function providerPaceFingerprint(
  providers: ReadonlyArray<ServerProvider>,
  nowMs: number,
): string {
  const bucketFor = (pace: PaceReading) =>
    pace.nearLimit
      ? "limit"
      : pace.paceDelta === null
        ? "unknown"
        : pace.paceDelta > 0 || (pace.worstUsedPercent ?? 0) >= 80
          ? "over"
          : "under";
  return providers
    .filter((provider) => provider.enabled !== false)
    .map((provider) => {
      const windows = provider.usageLimits?.windows ?? [];
      const windowState = windows
        .filter((window) => !isExpiredWindow(window.resetsAt, nowMs))
        .map((window) => `${window.id}=${bucketFor(summarizeWindows([window], nowMs))}`)
        .toSorted()
        .join(",");
      return `${provider.instanceId}:${provider.auth.status}:${provider.availability}:${windowState || "unknown"}`;
    })
    .toSorted()
    .join("|");
}
