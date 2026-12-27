import type { ServerProvider } from "@t3tools/contracts";

import {
  computeWindowPace,
  HARD_LIMIT_PERCENT,
  type PaceReading,
  type RoutingCandidateInstance,
} from "../domain/routing";
import type { RoleInstance } from "../orchestrator/boardRoles";
import { limitHits, type RunEvidence } from "../usage/limitHits";
import { windowsForModel } from "../usage/quotaPool";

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
      const pace = summarizeWindows(windowsForModel(provider?.driver ?? "", windows, slug), nowMs);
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

export interface RoutingWatch {
  /** Changes whenever routing could pick differently: window buckets, sign-in, availability, held models. */
  readonly fingerprint: string;
  /** The next moment routing could change with no new engine data, or null when none is pending. */
  readonly wakeAtMs: number | null;
  /** The wake is a used-up window's reset that the engine has not read usage since. */
  readonly staleReset: boolean;
}

// Minutes after a reset at which a still-unread window asks the engine again, doubling the gap each time.
const STALE_RESET_STEPS_MIN = [0, 5, 15, 35, 75, 155, 315];

export function routingWatch(
  providers: ReadonlyArray<ServerProvider>,
  threads: ReadonlyArray<RunEvidence>,
  nowMs: number,
): RoutingWatch {
  const bucketFor = (pace: PaceReading) =>
    pace.nearLimit
      ? "limit"
      : pace.paceDelta === null
        ? "unknown"
        : pace.paceDelta > 0 || (pace.worstUsedPercent ?? 0) >= 80
          ? "over"
          : "under";
  const enabled = providers.filter((provider) => provider.enabled !== false);
  const hits = limitHits(enabled, threads, nowMs);
  const windowState = enabled
    .map((provider) => {
      const windows = provider.usageLimits?.windows ?? [];
      const state = windows
        .filter((window) => !isExpiredWindow(window.resetsAt, nowMs))
        .map((window) => `${window.id}=${bucketFor(summarizeWindows([window], nowMs))}`)
        .toSorted()
        .join(",");
      return `${provider.instanceId}:${provider.auth.status}:${provider.availability}:${state || "unknown"}`;
    })
    .toSorted()
    .join("|");
  const held = hits
    .map((hit) => `${hit.instanceId}/${hit.model}`)
    .toSorted()
    .join(",");

  let resetWakeMs = Number.POSITIVE_INFINITY;
  for (const provider of enabled) {
    const checkedMs = Date.parse(provider.usageLimits?.checkedAt ?? "");
    for (const window of provider.usageLimits?.windows ?? []) {
      const resetMs = Date.parse(window.resetsAt ?? "");
      if (Math.round(window.usedPercent) < HARD_LIMIT_PERCENT || !(checkedMs < resetMs)) continue;
      const step = STALE_RESET_STEPS_MIN.find((minutes) => resetMs + minutes * 60_000 > nowMs);
      if (step !== undefined) resetWakeMs = Math.min(resetWakeMs, resetMs + step * 60_000);
    }
  }
  const wakeMs = Math.min(resetWakeMs, ...hits.map((hit) => hit.untilMs));
  return {
    fingerprint: `${windowState}!held=${held}`,
    wakeAtMs: Number.isFinite(wakeMs) ? wakeMs : null,
    staleReset: Number.isFinite(resetWakeMs) && resetWakeMs === wakeMs,
  };
}
