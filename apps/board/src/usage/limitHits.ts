import type { OrchestrationV2ThreadShell, ServerProvider } from "@t3tools/contracts";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";

import { agentsBaseId, baseInstanceId } from "../domain/orchestratorInstanceId";
import { poolsShare, type QuotaPool, quotaPool, windowsForModel } from "./quotaPool";

const MINUTE_MS = 60_000;
const HOLD_STEP_MS = 5 * MINUTE_MS;
const MAX_HOLD_MS = 30 * MINUTE_MS;
const LOOKBACK_MS = 24 * 60 * MINUTE_MS;
// The longest window any provider reports is weekly.
const MAX_RESET_AHEAD_MS = 8 * 24 * 60 * MINUTE_MS;

export type RunEvidence = Pick<
  OrchestrationV2ThreadShell,
  | "modelSelection"
  | "status"
  | "lastErrorClass"
  | "usageLimitResetAt"
  | "latestRunRequestedAt"
  | "latestRunCompletedAt"
  | "updatedAt"
  | "archivedAt"
>;

/** A model kept out of routing after a run on its quota hit a usage limit, until `untilMs`. */
export interface LimitHit {
  readonly instanceId: string;
  readonly model: string;
  readonly untilMs: number;
}

const isLimitFailure = (thread: RunEvidence) =>
  thread.archivedAt === null &&
  thread.status === "failed" &&
  thread.lastErrorClass === "usage_limit";

const isSuccess = (thread: RunEvidence) =>
  thread.archivedAt === null &&
  thread.status !== "failed" &&
  thread.lastErrorClass == null &&
  thread.latestRunCompletedAt != null;

/** A usage read taken after `afterMs` that shows `slug` can run again. */
function readHealthy(provider: ServerProvider, slug: string, afterMs: number, nowMs: number) {
  const limits = provider.usageLimits;
  return (
    limits !== undefined &&
    limits.unavailable === undefined &&
    Date.parse(limits.checkedAt) >= afterMs &&
    windowsForModel(provider.driver, limits.windows, slug).length > 0 &&
    exhaustedUsageWindow(provider, nowMs, slug) === undefined
  );
}

/**
 * Holds each quota a run used up: until the reset the run reported, and at least
 * 5 minutes per failure since the last success (capped at 30). A later success on
 * that quota, or a usage read after the minimum hold that shows the model healthy, ends it.
 */
export function limitHits(
  providers: ReadonlyArray<ServerProvider>,
  threads: ReadonlyArray<RunEvidence>,
  nowMs: number,
): ReadonlyArray<LimitHit> {
  if (!threads.some(isLimitFailure)) return [];
  const providerById = new Map<string, ServerProvider>(
    providers.map((provider) => [provider.instanceId, provider]),
  );
  const byPool = new Map<
    string,
    {
      readonly provider: ServerProvider;
      readonly pool: QuotaPool;
      lastSuccessMs: number;
      readonly failures: Array<{ readonly atMs: number; readonly resetAt: string | null }>;
    }
  >();
  for (const thread of threads) {
    const failed = isLimitFailure(thread);
    if (!failed && !isSuccess(thread)) continue;
    const instanceId = agentsBaseId(baseInstanceId(thread.modelSelection.instanceId));
    const provider = providerById.get(instanceId);
    if (provider === undefined) continue;
    const pool = quotaPool(provider.driver, thread.modelSelection.model);
    const key = `${instanceId}\0${pool}`;
    const entry = byPool.get(key) ?? {
      provider,
      pool,
      lastSuccessMs: Number.NEGATIVE_INFINITY,
      failures: [],
    };
    byPool.set(key, entry);
    const atMs = DateTime.toEpochMillis(
      thread.latestRunCompletedAt ?? thread.latestRunRequestedAt ?? thread.updatedAt,
    );
    if (failed) entry.failures.push({ atMs, resetAt: thread.usageLimitResetAt ?? null });
    else entry.lastSuccessMs = Math.max(entry.lastSuccessMs, atMs);
  }

  return [...byPool.values()].flatMap(({ provider, pool, lastSuccessMs, failures }) => {
    const open = failures.filter(({ atMs }) => atMs > lastSuccessMs && atMs > nowMs - LOOKBACK_MS);
    const latest = open.toSorted((left, right) => right.atMs - left.atMs)[0];
    if (latest === undefined) return [];
    const minimumUntilMs = latest.atMs + Math.min(HOLD_STEP_MS * open.length, MAX_HOLD_MS);
    // A reset at or before the failure is stale, as the engine's own limit recovery treats it.
    const resetMs = latest.resetAt === null ? Number.NaN : Date.parse(latest.resetAt);
    const trustedReset =
      resetMs > latest.atMs && resetMs <= latest.atMs + MAX_RESET_AHEAD_MS ? resetMs : 0;
    const untilMs = Math.max(trustedReset, minimumUntilMs);
    if (untilMs <= nowMs) return [];
    return provider.models
      .filter(
        (model) =>
          poolsShare(pool, quotaPool(provider.driver, model.slug)) &&
          !readHealthy(provider, model.slug, minimumUntilMs, nowMs),
      )
      .map((model) => ({ instanceId: provider.instanceId, model: model.slug, untilMs }));
  });
}

interface HoldableModel {
  readonly slug: string;
  readonly usageOut: { readonly resetsAt: string | null } | null;
}

/** Marks each held model as out of usage until its hold ends; a used-up window keeps its own reset. */
export function withLimitHits<
  I extends { readonly instanceId: string; readonly models: ReadonlyArray<HoldableModel> },
>(instances: ReadonlyArray<I>, hits: ReadonlyArray<LimitHit>): ReadonlyArray<I> {
  if (hits.length === 0) return instances;
  const untilByModel = new Map(hits.map((hit) => [`${hit.instanceId}\0${hit.model}`, hit.untilMs]));
  return instances.map((instance) => ({
    ...instance,
    models: instance.models.map((model) => {
      const untilMs = untilByModel.get(`${instance.instanceId}\0${model.slug}`);
      return untilMs === undefined || model.usageOut !== null
        ? model
        : { ...model, usageOut: { resetsAt: new Date(untilMs).toISOString() } };
    }),
  }));
}
