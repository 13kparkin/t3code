import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

import type { RoleOverride } from "./board";
import { agentsInstanceId } from "./orchestratorInstanceId";
import {
  type CatalogEntry,
  type CatalogFreshness,
  type EffortProfile,
  type LivePricingSnapshot,
  TICKET_COMPLEXITIES,
  type TicketComplexity,
} from "./routingCatalog";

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

export function ruleMatches(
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
  return { pacePercent, deltaPercent: Math.round(window.usedPercent) - pacePercent };
}

export function formatResetShort(resetsAt: string, nowMs: number): string {
  const mins = Math.round(Math.max(0, Date.parse(resetsAt) - nowMs) / 60_000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const hours = Math.floor(mins / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d ${hours % 24}h`;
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

export interface PickDecisionFormatInput {
  readonly status: "ok" | "blocked";
  readonly layer: RoutingLayer;
  readonly target: {
    readonly providerInstanceId?: string;
    readonly model?: string;
    readonly options?: Readonly<Record<string, string>>;
  };
  readonly reason: string;
  readonly alternatives: ReadonlyArray<string>;
  readonly stalenessNote: string | null;
}

export function formatPickDecisionLine(params: {
  readonly timeIso: string;
  readonly ticketKey: string | null;
  readonly roleName: string;
  readonly complexity: TicketComplexity;
  readonly decision: PickDecisionFormatInput;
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

export const HARD_LIMIT_PERCENT = 95;
export const OVER_PACE_WARN_PERCENT = 80;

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

export interface RoutingTarget {
  readonly providerInstanceId?: string;
  readonly model?: string;
  readonly options?: Readonly<Record<string, string>>;
}

export interface SuggestedFallback {
  readonly target: RoutingTarget;
  readonly summary: string;
}

export const UNKNOWN_PACE: PaceReading = {
  worstUsedPercent: null,
  paceDelta: null,
  nearLimit: false,
  resetsAt: null,
  summary: "usage unknown",
};

export function paceBucket(pace: PaceReading): 0 | 1 | 2 {
  if (pace.paceDelta === null) return 1;
  if (pace.paceDelta > 0 || (pace.worstUsedPercent ?? 0) >= OVER_PACE_WARN_PERCENT) return 2;
  return 0;
}

export function childInstanceId(
  drivers: Readonly<Record<string, string>>,
  instanceId: string,
): string {
  return drivers[instanceId] === "claudeAgent" ? agentsInstanceId(instanceId) : instanceId;
}

export function targetOn(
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

function isActiveUsageOut(
  out: { readonly resetsAt: string | null } | null | undefined,
  nowMs: number,
): out is { readonly resetsAt: string | null } {
  if (out == null) return false;
  if (out.resetsAt === null) return true;
  const resetMs = Date.parse(out.resetsAt);
  return Number.isNaN(resetMs) || resetMs > nowMs;
}

export function runProblem(
  instance: RoutingCandidateInstance | undefined,
  instanceId: string,
  model: string,
  nowMs: number,
): string | null {
  if (instance === undefined) return `${instanceId} is not on.`;
  if (instance.unavailable !== null) return `${instance.name}: ${instance.unavailable}`;
  if (instance.signIn === "signed-out") return `${instance.name} is signed out.`;
  const out = instance.models.find((entry) => entry.slug === model)?.usageOut;
  if (isActiveUsageOut(out, nowMs)) {
    const reset =
      out.resetsAt === null ? "" : `, resets in ${formatResetShort(out.resetsAt, nowMs)}`;
    return `${instance.name} usage has run out${reset}.`;
  }
  return instance.offered.includes(model) ? null : `${instanceId} does not offer ${model}.`;
}

export function claudeCanSpill(
  boardInstance: RoutingCandidateInstance | undefined,
  drivers: Readonly<Record<string, string>>,
  boardInstanceId: string | null,
  nowMs: number,
): boolean {
  if (boardInstanceId === null || drivers[boardInstanceId] !== "claudeAgent") return true;
  if (boardInstance === undefined) return true;
  if (boardInstance.unavailable !== null || boardInstance.signIn === "signed-out") return true;
  if (
    boardInstance.instanceWorstUsedPercent !== null &&
    boardInstance.instanceWorstUsedPercent >= HARD_LIMIT_PERCENT
  ) {
    return true;
  }
  if (
    boardInstance.models.some(
      (model) => isActiveUsageOut(model.usageOut, nowMs) && model.slug.includes("opus"),
    )
  ) {
    return true;
  }
  // Never spill merely when Claude usage is unknown.
  if (boardInstance.instancePaceDelta === null) return false;
  return boardInstance.instancePaceDelta > 0;
}

export function effectiveCostPerTask(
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

export interface RoutingRoleSpec {
  readonly name: string;
  readonly model: { readonly slug: string; readonly effort: string };
}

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
