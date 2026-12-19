import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

import type { RoleOverride } from "./board";
import { agentsInstanceId } from "./orchestratorInstanceId";
import {
  type CatalogEntry,
  type CatalogFreshness,
  type EffortProfile,
  formatFreshnessTag,
  type LivePricingSnapshot,
  resolveCatalogFreshness,
  roleRoutingPolicy,
  TICKET_COMPLEXITIES,
  type TicketComplexity,
  TIER_RANK,
} from "./routingCatalog";

export const HARD_LIMIT_PERCENT = 95;
const OVER_PACE_WARN_PERCENT = 80;

export const RoutingTargetOverride = Schema.Struct({
  instanceId: Schema.optionalKey(Schema.String.check(Schema.isNonEmpty())),
  model: Schema.String.check(Schema.isNonEmpty()),
  effort: Schema.optionalKey(Schema.String.check(Schema.isNonEmpty())),
});
export type RoutingTargetOverride = typeof RoutingTargetOverride.Type;

export const TicketRoutingOverride = Schema.Struct({
  target: Schema.optionalKey(RoutingTargetOverride),
  roles: Schema.optionalKey(Schema.Record(Schema.String, RoutingTargetOverride)),
  reason: Schema.optionalKey(Schema.String),
});
export type TicketRoutingOverride = typeof TicketRoutingOverride.Type;

export const StandingRuleMatch = Schema.Struct({
  roles: Schema.optionalKey(Schema.Array(Schema.String.check(Schema.isNonEmpty()))),
  complexity: Schema.optionalKey(Schema.Array(Schema.Literals(TICKET_COMPLEXITIES))),
  ticketPrefix: Schema.optionalKey(Schema.String.check(Schema.isNonEmpty())),
});
export type StandingRuleMatch = typeof StandingRuleMatch.Type;

export const StandingRule = Schema.Union([
  Schema.Struct({
    id: Schema.String.check(Schema.isNonEmpty()),
    kind: Schema.Literal("pin"),
    match: StandingRuleMatch,
    target: RoutingTargetOverride,
    note: Schema.String,
  }),
  Schema.Struct({
    id: Schema.String.check(Schema.isNonEmpty()),
    kind: Schema.Literal("forbid_provider"),
    match: StandingRuleMatch,
    provider: Schema.String.check(Schema.isNonEmpty()),
    note: Schema.String,
  }),
  Schema.Struct({
    id: Schema.String.check(Schema.isNonEmpty()),
    kind: Schema.Literal("forbid_model"),
    match: StandingRuleMatch,
    model: Schema.String.check(Schema.isNonEmpty()),
    note: Schema.String,
  }),
]);
export type StandingRule = typeof StandingRule.Type;

export interface StandingRuleProblem {
  readonly line: number;
  readonly message: string;
}

export interface ParsedStandingRules {
  readonly rules: ReadonlyArray<StandingRule>;
  readonly problems: ReadonlyArray<StandingRuleProblem>;
}

const decodeStandingRule = Schema.decodeUnknownResult(Schema.fromJsonString(StandingRule));
const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1();
const ROUTING_FENCE_OPEN = /^```routing(?:-rules)?\s*$/;
const ROUTING_FENCE_CLOSE = /^```\s*$/;

export function parseStandingRules(preferencesMd: string | null): ParsedStandingRules {
  if (preferencesMd === null) return { rules: [], problems: [] };
  const rules: StandingRule[] = [];
  const problems: StandingRuleProblem[] = [];
  const lines = preferencesMd.split("\n");
  let inside = false;
  for (let index = 0; index < lines.length; index += 1) {
    const raw = (lines[index] ?? "").trim();
    if (!inside) {
      if (ROUTING_FENCE_OPEN.test(raw)) inside = true;
      continue;
    }
    if (ROUTING_FENCE_CLOSE.test(raw)) {
      inside = false;
      continue;
    }
    if (raw === "" || raw.startsWith("#")) continue;
    const decoded = decodeStandingRule(raw, { errors: "all" });
    if (Result.isSuccess(decoded)) {
      rules.push(decoded.success);
    } else {
      const detail = formatIssues(decoded.failure.issue)
        .issues.map(
          (issue) => `${issue.path?.length ? `${issue.path.join(".")} ` : ""}${issue.message}`,
        )
        .join("; ");
      problems.push({ line: index + 1, message: detail || "invalid routing rule" });
    }
  }
  return { rules, problems };
}

export interface PaceReading {
  readonly worstUsedPercent: number | null;
  readonly paceDelta: number | null;
  readonly nearLimit: boolean;
  readonly resetsAt: string | null;
  readonly summary: string;
}

export interface RoutingCandidateModel {
  readonly slug: string;
  readonly effort: {
    readonly id: string;
    readonly choices: ReadonlyArray<{ readonly id: string }>;
  } | null;
  readonly usageOut: { readonly resetsAt: string | null } | null;
}

export interface RoutingCandidateInstance {
  readonly instanceId: string;
  readonly name: string;
  readonly driver: string;
  readonly signIn: string;
  readonly unavailable: string | null;
  readonly offered: ReadonlyArray<string>;
  readonly models: ReadonlyArray<RoutingCandidateModel>;
  readonly paceByModel: Readonly<Record<string, PaceReading>>;
  readonly instancePaceDelta: number | null;
  readonly instanceWorstUsedPercent: number | null;
}

export interface RoutingRoleSpec {
  readonly name: string;
  readonly model: { readonly slug: string; readonly effort: string };
}

export interface RoutingTarget {
  readonly providerInstanceId?: string;
  readonly model?: string;
  readonly options?: Readonly<Record<string, string>>;
}

export type RoutingLayer =
  | { readonly layer: 1; readonly kind: "ticket-override"; readonly ticketKey: string }
  | { readonly layer: 2; readonly kind: "standing-rule"; readonly ruleId: string }
  | { readonly layer: 3; readonly kind: "automatic" }
  | {
      readonly layer: 4;
      readonly kind: "settings-fallback";
      readonly scope: "board" | "all-boards";
    }
  | { readonly layer: 0; readonly kind: "pinned-board" }
  | { readonly layer: 0; readonly kind: "pinned-all-boards" }
  | { readonly layer: 0; readonly kind: "built-in" };

export interface RoutingInput {
  readonly role: RoutingRoleSpec;
  readonly complexity: TicketComplexity;
  readonly ticketKey: string | null;
  readonly ticketOverride: TicketRoutingOverride | undefined;
  readonly standingRules: ReadonlyArray<StandingRule>;
  readonly boardPin: RoleOverride | undefined;
  readonly allBoardsPin: RoleOverride | undefined;
  readonly autoRouting: boolean;
  readonly boardInstanceId: string | null;
  readonly instances: ReadonlyArray<RoutingCandidateInstance>;
  readonly drivers: Readonly<Record<string, string>>;
  readonly catalog: ReadonlyArray<CatalogEntry>;
  readonly livePricing: LivePricingSnapshot | null;
  readonly nowMs: number;
}

export interface SuggestedFallback {
  readonly target: RoutingTarget;
  readonly summary: string;
}

export type RoutingDecision =
  | {
      readonly status: "ok";
      readonly layer: RoutingLayer;
      readonly target: RoutingTarget;
      readonly driver: string | null;
      readonly reason: string;
      readonly alternatives: ReadonlyArray<string>;
      readonly freshness: CatalogFreshness;
      readonly stalenessNote: string | null;
    }
  | {
      readonly status: "blocked";
      readonly layer: RoutingLayer;
      readonly target: RoutingTarget;
      readonly driver: string | null;
      readonly reason: string;
      readonly alternatives: ReadonlyArray<string>;
      readonly freshness: CatalogFreshness;
      readonly stalenessNote: string | null;
      readonly suggestedFallback: SuggestedFallback | null;
    };

export interface WindowPaceInput {
  readonly usedPercent: number;
  readonly resetsAt?: string | null | undefined;
  readonly windowDurationMins?: number | null | undefined;
}

export function computeWindowPace(
  window: WindowPaceInput,
  nowMs: number,
): { readonly pacePercent: number; readonly deltaPercent: number } | null {
  if (!window.resetsAt || !window.windowDurationMins || window.windowDurationMins <= 0) {
    return null;
  }
  const resetsMs = Date.parse(window.resetsAt);
  if (Number.isNaN(resetsMs)) return null;
  const durationMs = window.windowDurationMins * 60 * 1000;
  const elapsedMs = Math.min(durationMs, Math.max(0, durationMs - (resetsMs - nowMs)));
  const pacePercent = Math.round((elapsedMs / durationMs) * 100);
  const deltaPercent = Math.round(window.usedPercent) - pacePercent;
  return { pacePercent, deltaPercent };
}

export function layerLabel(layer: RoutingLayer): string {
  switch (layer.kind) {
    case "ticket-override":
      return `ticket-override (${layer.ticketKey})`;
    case "standing-rule":
      return `standing-rule (rule=${layer.ruleId})`;
    case "automatic":
      return "automatic";
    case "settings-fallback":
      return `settings-fallback (${layer.scope})`;
    case "pinned-board":
      return "pinned-board";
    case "pinned-all-boards":
      return "pinned-all-boards";
    case "built-in":
      return "built-in";
  }
}

export function formatPickDecisionLine(params: {
  readonly timeIso: string;
  readonly ticketKey: string | null;
  readonly roleName: string;
  readonly complexity: TicketComplexity;
  readonly decision: RoutingDecision;
}): string {
  const { timeIso, ticketKey, roleName, complexity, decision } = params;
  const who = ticketKey === null ? roleName : `${ticketKey} ${roleName}`;
  const targetStr =
    decision.status === "blocked"
      ? `BLOCKED (${decision.target.providerInstanceId ?? "none"}/${decision.target.model ?? "none"})`
      : [
          decision.target.providerInstanceId ?? "default",
          decision.target.model ?? "orchestrator-model",
          Object.values(decision.target.options ?? {})[0],
        ]
          .filter(Boolean)
          .join("/");
  const alternatives =
    decision.alternatives.length === 0 ? "-" : decision.alternatives.slice(0, 4).join(", ");
  const stale = decision.stalenessNote === null ? "" : ` ${decision.stalenessNote}`;
  return [
    timeIso,
    `route ${who} -> ${targetStr}`,
    alternatives,
    `layer=${layerLabel(decision.layer)} complexity=${complexity} ${decision.reason}${stale}`,
    "roles/registry.md",
  ].join("\t");
}

function formatResetShort(resetsAt: string, nowMs: number): string {
  const ms = Math.max(0, Date.parse(resetsAt) - nowMs);
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

function childInstanceId(drivers: Readonly<Record<string, string>>, instanceId: string): string {
  return drivers[instanceId] === "claudeAgent" ? agentsInstanceId(instanceId) : instanceId;
}

function targetOn(
  instances: ReadonlyArray<RoutingCandidateInstance>,
  drivers: Readonly<Record<string, string>>,
  instanceId: string,
  model: string,
  effort: string | undefined,
): RoutingTarget {
  const control = instances
    .find((entry) => entry.instanceId === instanceId)
    ?.models.find((entry) => entry.slug === model)?.effort;
  return {
    providerInstanceId: childInstanceId(drivers, instanceId),
    model,
    ...(effort === undefined || control == null ? {} : { options: { [control.id]: effort } }),
  };
}

function runProblem(
  instance: RoutingCandidateInstance | undefined,
  instanceId: string,
  model: string,
  nowMs: number,
): string | null {
  if (instance === undefined) return `${instanceId} is not on.`;
  if (instance.unavailable !== null) return `${instance.name}: ${instance.unavailable}`;
  if (instance.signIn === "signed-out") return `${instance.name} is signed out.`;
  const out = instance.models.find((entry) => entry.slug === model)?.usageOut;
  if (out != null) {
    const reset =
      out.resetsAt === null ? "" : `, resets in ${formatResetShort(out.resetsAt, nowMs)}`;
    return `${instance.name} usage has run out${reset}.`;
  }
  return instance.offered.includes(model) ? null : `${instanceId} does not offer ${model}.`;
}

function ruleMatches(
  match: StandingRuleMatch,
  roleName: string,
  complexity: TicketComplexity,
  ticketKey: string | null,
): boolean {
  if (match.roles !== undefined && match.roles.length > 0 && !match.roles.includes(roleName)) {
    return false;
  }
  if (
    match.complexity !== undefined &&
    match.complexity.length > 0 &&
    !match.complexity.includes(complexity)
  ) {
    return false;
  }
  if (match.ticketPrefix !== undefined) {
    if (ticketKey === null || !ticketKey.startsWith(match.ticketPrefix)) return false;
  }
  return true;
}

const UNKNOWN_PACE: PaceReading = {
  worstUsedPercent: null,
  paceDelta: null,
  nearLimit: false,
  resetsAt: null,
  summary: "usage unknown",
};

function paceBucket(pace: PaceReading): 0 | 1 | 2 {
  if (pace.paceDelta === null) return 1;
  if (pace.paceDelta > 0 || (pace.worstUsedPercent ?? 0) >= OVER_PACE_WARN_PERCENT) return 2;
  return 0;
}

function claudeCanSpill(
  boardInstance: RoutingCandidateInstance | undefined,
  drivers: Readonly<Record<string, string>>,
  boardInstanceId: string | null,
): boolean {
  if (boardInstanceId === null) return true;
  if (drivers[boardInstanceId] !== "claudeAgent") return true;
  if (boardInstance === undefined) return true;
  if (boardInstance.unavailable !== null || boardInstance.signIn === "signed-out") return true;
  if (
    boardInstance.instanceWorstUsedPercent !== null &&
    boardInstance.instanceWorstUsedPercent >= HARD_LIMIT_PERCENT
  ) {
    return true;
  }
  if (
    boardInstance.models.some((model) => model.usageOut !== null && model.slug.includes("opus"))
  ) {
    return true;
  }
  // Never spill merely when Claude usage is unknown.
  if (boardInstance.instancePaceDelta === null) return false;
  return boardInstance.instancePaceDelta > 0;
}

function effectiveCostPerTask(
  entry: CatalogEntry,
  profile: EffortProfile,
  livePricing: LivePricingSnapshot | null,
  freshness: CatalogFreshness,
): number {
  if (freshness.state !== "live-fresh" || livePricing === null || entry.openRouterId === null) {
    return profile.costPerTaskUsd;
  }
  const live = livePricing.models[entry.openRouterId];
  if (live === undefined) return profile.costPerTaskUsd;
  const curatedBlended = 0.75 * entry.inputPerMTok + 0.25 * entry.outputPerMTok;
  const liveBlended = 0.75 * live.inputPerMTok + 0.25 * live.outputPerMTok;
  if (curatedBlended <= 0 || liveBlended <= 0) return profile.costPerTaskUsd;
  return profile.costPerTaskUsd * (liveBlended / curatedBlended);
}

interface ScoredCandidate {
  readonly instance: RoutingCandidateInstance;
  readonly entry: CatalogEntry;
  readonly profile: EffortProfile;
  readonly pace: PaceReading;
  readonly bucket: 0 | 1 | 2;
  readonly costUsd: number;
  readonly target: RoutingTarget;
}

const COMPLEXITY_BASE: Readonly<Record<TicketComplexity, number>> = {
  simple: 0,
  standard: 1,
  hard: 2,
};

function pickAutomatic(
  input: RoutingInput,
  freshness: CatalogFreshness,
  stalenessNote: string | null,
): { readonly decision: RoutingDecision | null; readonly alternatives: ReadonlyArray<string> } {
  const policy = roleRoutingPolicy(input.role.name);
  const minRank = TIER_RANK[policy.minTier];
  const maxRank = TIER_RANK[policy.maxTier];
  const requiredRank = Math.min(maxRank, Math.max(minRank, COMPLEXITY_BASE[input.complexity]));
  const allowFrontier = input.complexity === "hard" && policy.maxTier === "frontier";
  const boardInstance = input.instances.find((entry) => entry.instanceId === input.boardInstanceId);
  const boardIsClaude =
    input.boardInstanceId !== null && input.drivers[input.boardInstanceId] === "claudeAgent";
  const allowSpillover =
    !policy.needsPlugin && claudeCanSpill(boardInstance, input.drivers, input.boardInstanceId);

  const matchingDenies = input.standingRules.filter(
    (rule) =>
      rule.kind !== "pin" &&
      ruleMatches(rule.match, input.role.name, input.complexity, input.ticketKey),
  );

  const eligible: ScoredCandidate[] = [];
  const excluded: string[] = [];

  for (const instance of input.instances) {
    if (boardIsClaude && instance.driver !== "claudeAgent" && !allowSpillover) {
      excluded.push(
        `${instance.instanceId} (${policy.needsPlugin ? "claude-only role" : "Claude under pace or unknown"})`,
      );
      continue;
    }
    const deniedByProvider = matchingDenies.find(
      (rule) =>
        rule.kind === "forbid_provider" &&
        (rule.provider === instance.instanceId || rule.provider === instance.driver),
    );
    if (deniedByProvider !== undefined) {
      excluded.push(`${instance.instanceId} (rule=${deniedByProvider.id})`);
      continue;
    }

    for (const entry of input.catalog) {
      if (!entry.drivers.includes(instance.driver as "claudeAgent" | "antigravity" | "codex")) {
        continue;
      }
      if (entry.hardOnly && input.complexity !== "hard") {
        excluded.push(`${entry.slug} (hard-only)`);
        continue;
      }
      const deniedByModel = matchingDenies.find(
        (rule) => rule.kind === "forbid_model" && rule.model === entry.slug,
      );
      if (deniedByModel !== undefined) {
        excluded.push(`${entry.slug} (rule=${deniedByModel.id})`);
        continue;
      }
      const problem = runProblem(instance, instance.instanceId, entry.slug, input.nowMs);
      if (problem !== null) {
        excluded.push(`${instance.instanceId}/${entry.slug} (${problem})`);
        continue;
      }
      const pace = instance.paceByModel[entry.slug] ?? UNKNOWN_PACE;
      if (
        pace.nearLimit ||
        (pace.worstUsedPercent !== null && pace.worstUsedPercent >= HARD_LIMIT_PERCENT)
      ) {
        excluded.push(`${instance.instanceId}/${entry.slug} (near limit: ${pace.summary})`);
        continue;
      }
      const modelMeta = instance.models.find((model) => model.slug === entry.slug);
      const supportedEfforts = modelMeta?.effort?.choices.map((choice) => choice.id) ?? null;

      for (const profile of entry.profiles) {
        const rank = TIER_RANK[profile.tier];
        if (rank < minRank || rank > maxRank) continue;
        if (profile.tier === "frontier" && !allowFrontier) continue;
        if (
          supportedEfforts !== null &&
          supportedEfforts.length > 0 &&
          !supportedEfforts.includes(profile.effort)
        ) {
          continue;
        }
        eligible.push({
          instance,
          entry,
          profile,
          pace,
          bucket: paceBucket(pace),
          costUsd: effectiveCostPerTask(entry, profile, input.livePricing, freshness),
          target: targetOn(
            input.instances,
            input.drivers,
            instance.instanceId,
            entry.slug,
            profile.effort,
          ),
        });
      }
    }
  }

  let pool = eligible.filter((candidate) => TIER_RANK[candidate.profile.tier] >= requiredRank);
  let downgraded = false;
  if (pool.length === 0 && eligible.length > 0) {
    const highestRank = Math.max(...eligible.map((candidate) => TIER_RANK[candidate.profile.tier]));
    pool = eligible.filter((candidate) => TIER_RANK[candidate.profile.tier] === highestRank);
    downgraded = true;
  }

  if (pool.length === 0) {
    return { decision: null, alternatives: excluded };
  }

  pool.sort((a, b) => {
    if (a.bucket !== b.bucket) return a.bucket - b.bucket;
    if (a.costUsd !== b.costUsd) return a.costUsd - b.costUsd;
    const deltaA = a.pace.paceDelta ?? 0;
    const deltaB = b.pace.paceDelta ?? 0;
    if (deltaA !== deltaB) return deltaA - deltaB;
    const claudeA = a.instance.driver === "claudeAgent" ? 0 : 1;
    const claudeB = b.instance.driver === "claudeAgent" ? 0 : 1;
    if (claudeA !== claudeB) return claudeA - claudeB;
    return `${a.instance.instanceId}/${a.entry.slug}/${a.profile.effort}`.localeCompare(
      `${b.instance.instanceId}/${b.entry.slug}/${b.profile.effort}`,
    );
  });

  const best = pool[0]!;
  const runnerUps = pool
    .slice(1, 4)
    .map(
      (candidate) =>
        `${candidate.instance.instanceId}/${candidate.entry.slug}@${candidate.profile.effort} ($${candidate.costUsd.toFixed(3)}, ${candidate.pace.summary})`,
    );
  const spillNote =
    boardIsClaude && best.instance.driver !== "claudeAgent"
      ? `spillover from Claude (${boardInstance?.instancePaceDelta !== null && boardInstance?.instancePaceDelta !== undefined ? `pace ${boardInstance.instancePaceDelta > 0 ? "+" : ""}${boardInstance.instancePaceDelta}%` : "unavailable/limit"}), `
      : "";
  const downgradeNote = downgraded ? "downgraded: no candidate met target tier, " : "";
  const reason = `${downgradeNote}${spillNote}${best.profile.tier} tier, ${best.pace.summary}, est $${best.costUsd.toFixed(3)}/task`;
  return {
    decision: {
      status: "ok",
      layer: { layer: 3, kind: "automatic" },
      target: best.target,
      driver: best.instance.driver,
      reason,
      alternatives: [...runnerUps, ...excluded.slice(0, 3)],
      freshness,
      stalenessNote,
    },
    alternatives: [...runnerUps, ...excluded.slice(0, 3)],
  };
}

function resolveStatic(input: RoutingInput, freshness: CatalogFreshness): RoutingDecision {
  const own = input.boardPin;
  const pick = own ?? input.allBoardsPin;
  const find = (id: string | null) => input.instances.find((entry) => entry.instanceId === id);
  if (pick !== undefined) {
    const layer: RoutingLayer =
      own !== undefined
        ? { layer: 0, kind: "pinned-board" }
        : { layer: 0, kind: "pinned-all-boards" };
    const id = pick.instanceId ?? input.boardInstanceId;
    if (id === null) {
      return {
        status: "blocked",
        layer,
        target: {},
        driver: null,
        reason: "No provider is running to check the model against.",
        alternatives: [],
        freshness,
        stalenessNote: null,
        suggestedFallback: null,
      };
    }
    const instance = find(id);
    const problem = runProblem(instance, id, pick.model, input.nowMs);
    const target = targetOn(input.instances, input.drivers, id, pick.model, pick.effort);
    const driver = input.drivers[id] ?? null;
    if (problem !== null) {
      return {
        status: "blocked",
        layer,
        target,
        driver,
        reason: problem,
        alternatives: [],
        freshness,
        stalenessNote: null,
        suggestedFallback: null,
      };
    }
    return {
      status: "ok",
      layer,
      target,
      driver,
      reason: "automatic routing is off",
      alternatives: [],
      freshness,
      stalenessNote: null,
    };
  }
  const id = input.boardInstanceId;
  const instance = find(id);
  const driver = id === null ? null : (input.drivers[id] ?? null);
  if (id !== null && instance?.offered.includes(input.role.model.slug) === true) {
    return {
      status: "ok",
      layer: { layer: 0, kind: "built-in" },
      target: targetOn(
        input.instances,
        input.drivers,
        id,
        input.role.model.slug,
        input.role.model.effort,
      ),
      driver,
      reason: "built-in default",
      alternatives: [],
      freshness,
      stalenessNote: null,
    };
  }
  return {
    status: "ok",
    layer: { layer: 0, kind: "built-in" },
    target: id === null ? {} : { providerInstanceId: childInstanceId(input.drivers, id) },
    driver,
    reason: `${input.role.model.slug} is not offered by ${id ?? "any provider"}, so it uses the orchestrator's model`,
    alternatives: [],
    freshness,
    stalenessNote: null,
  };
}

function resolveExplicitOverride(
  input: RoutingInput,
  override: RoutingTargetOverride,
  layer: RoutingLayer,
  note: string | undefined,
  freshness: CatalogFreshness,
  stalenessNote: string | null,
): RoutingDecision {
  const id = override.instanceId ?? input.boardInstanceId;
  const autoPreview = pickAutomatic(input, freshness, stalenessNote).decision;
  const suggestedFallback: SuggestedFallback | null =
    autoPreview !== null && autoPreview.status === "ok"
      ? { target: autoPreview.target, summary: autoPreview.reason }
      : null;

  if (id === null) {
    return {
      status: "blocked",
      layer,
      target: {},
      driver: null,
      reason: "No provider is running to check the override against.",
      alternatives: autoPreview?.alternatives ?? [],
      freshness,
      stalenessNote,
      suggestedFallback,
    };
  }
  const instance = input.instances.find((entry) => entry.instanceId === id);
  const driver = input.drivers[id] ?? null;
  const target = targetOn(input.instances, input.drivers, id, override.model, override.effort);
  const problem = runProblem(instance, id, override.model, input.nowMs);
  if (problem !== null) {
    return {
      status: "blocked",
      layer,
      target,
      driver,
      reason: problem,
      alternatives: autoPreview?.alternatives ?? [],
      freshness,
      stalenessNote,
      suggestedFallback,
    };
  }
  return {
    status: "ok",
    layer,
    target,
    driver,
    reason: note && note.trim() !== "" ? note.trim() : layerLabel(layer),
    alternatives: [],
    freshness,
    stalenessNote,
  };
}

export function pickRoleTarget(input: RoutingInput): RoutingDecision {
  const freshness = resolveCatalogFreshness(input.catalog, input.livePricing, input.nowMs);
  if (!input.autoRouting) {
    // q-T-243-design: OFF restores exact legacy static resolution and ignores L1/L2 overrides.
    return resolveStatic(input, freshness);
  }
  const stalenessNote =
    freshness.state === "live-stale-cache" ||
    (freshness.state === "offline-curated" && freshness.stale)
      ? formatFreshnessTag(input.catalog, freshness, input.nowMs)
      : null;

  // 1. Per-ticket / per-task override (tickets.json).
  const ticketTarget =
    input.ticketOverride?.roles?.[input.role.name] ?? input.ticketOverride?.target;
  if (ticketTarget !== undefined) {
    return resolveExplicitOverride(
      input,
      ticketTarget,
      { layer: 1, kind: "ticket-override", ticketKey: input.ticketKey ?? "ticket" },
      input.ticketOverride?.reason,
      freshness,
      stalenessNote,
    );
  }

  // 2. Standing rules (preferences.md).
  const pinRule = input.standingRules.find(
    (rule): rule is Extract<StandingRule, { readonly kind: "pin" }> =>
      rule.kind === "pin" &&
      ruleMatches(rule.match, input.role.name, input.complexity, input.ticketKey),
  );
  if (pinRule !== undefined) {
    return resolveExplicitOverride(
      input,
      pinRule.target,
      { layer: 2, kind: "standing-rule", ruleId: pinRule.id },
      pinRule.note,
      freshness,
      stalenessNote,
    );
  }

  // 3. Automatic routing wins over Settings models when ON.
  const auto = pickAutomatic(input, freshness, stalenessNote);
  if (auto.decision !== null) return auto.decision;

  // 4. Settings models apply only as a logged fallback when automatic routing finds no runnable candidate.
  const fallbackPin = input.boardPin ?? input.allBoardsPin;
  if (fallbackPin !== undefined) {
    const scope = input.boardPin !== undefined ? "board" : "all-boards";
    const layer: RoutingLayer = { layer: 4, kind: "settings-fallback", scope };
    const id = fallbackPin.instanceId ?? input.boardInstanceId;
    if (id !== null) {
      const instance = input.instances.find((entry) => entry.instanceId === id);
      const problem = runProblem(instance, id, fallbackPin.model, input.nowMs);
      const target = targetOn(
        input.instances,
        input.drivers,
        id,
        fallbackPin.model,
        fallbackPin.effort,
      );
      if (problem === null) {
        return {
          status: "ok",
          layer,
          target,
          driver: input.drivers[id] ?? null,
          reason: `automatic router had no runnable candidate; fell back to ${scope} Settings model`,
          alternatives: auto.alternatives,
          freshness,
          stalenessNote,
        };
      }
      return {
        status: "blocked",
        layer,
        target,
        driver: input.drivers[id] ?? null,
        reason: `automatic router had no runnable candidate, and ${scope} Settings fallback cannot run: ${problem}`,
        alternatives: auto.alternatives,
        freshness,
        stalenessNote,
        suggestedFallback: null,
      };
    }
  }

  return {
    status: "blocked",
    layer: { layer: 3, kind: "automatic" },
    target: {},
    driver: null,
    reason: "no runnable candidate meets this role's requirements",
    alternatives: auto.alternatives,
    freshness,
    stalenessNote,
    suggestedFallback: null,
  };
}
