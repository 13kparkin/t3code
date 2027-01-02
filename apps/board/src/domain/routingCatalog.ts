import * as Schema from "effect/Schema";

export const TICKET_COMPLEXITIES = ["simple", "standard", "hard"] as const;
export type TicketComplexity = (typeof TICKET_COMPLEXITIES)[number];

export const CAPABILITY_TIERS = ["fast", "balanced", "strong", "frontier"] as const;
export type CapabilityTier = (typeof CAPABILITY_TIERS)[number];

export const TIER_RANK = {
  fast: 0,
  balanced: 1,
  strong: 2,
  frontier: 3,
} as const satisfies Record<CapabilityTier, number>;

export const CATALOG_MAX_AGE_DAYS = 60;
export const LIVE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const LIVE_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface EffortProfile {
  readonly effort: string;
  readonly tier: CapabilityTier;
  readonly costPerTaskUsd: number;
}

export interface CatalogEntry {
  readonly slug: string;
  readonly openRouterId: string | null;
  readonly drivers: ReadonlyArray<"claudeAgent" | "antigravity" | "codex">;
  readonly profiles: ReadonlyArray<EffortProfile>;
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
  readonly aaIntelligenceIndex: number | null;
  readonly hardOnly: boolean;
  readonly sourceUrl: string;
  readonly verifiedAt: string;
}

export interface RoleRoutingPolicy {
  readonly name: string;
  readonly minTier: CapabilityTier;
  readonly maxTier: CapabilityTier;
  readonly needsPlugin: boolean;
  readonly needsBackgroundWait?: boolean;
}

export const LiveCatalogModel = Schema.Struct({
  openRouterId: Schema.String,
  inputPerMTok: Schema.Finite,
  outputPerMTok: Schema.Finite,
  aaIntelligenceIndex: Schema.NullOr(Schema.Finite),
});
export type LiveCatalogModel = typeof LiveCatalogModel.Type;

export const LivePricingSnapshot = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  fetchedAt: Schema.String,
  etag: Schema.NullOr(Schema.String),
  models: Schema.Record(Schema.String, LiveCatalogModel),
});
export type LivePricingSnapshot = typeof LivePricingSnapshot.Type;

export type CatalogFreshness =
  | { readonly state: "live-fresh"; readonly fetchedAt: string; readonly ageHours: number }
  | { readonly state: "live-stale-cache"; readonly fetchedAt: string; readonly ageDays: number }
  | {
      readonly state: "offline-curated";
      readonly verifiedAt: string;
      readonly ageDays: number;
      readonly stale: boolean;
    };

const ANTHROPIC_PRICING_SOURCE = "https://platform.claude.com/docs/en/about-claude/pricing";
const ANTHROPIC_COST_GUIDE_SOURCE =
  "https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence";
const OPENROUTER_MODELS_SOURCE = "https://openrouter.ai/api/v1/models";

// Anthropic cost-per-task priors come from Anthropic's SWE-bench Pro subset;
// other rows use blended-price ratios calibrated to the same scale.
export const CURATED_MODEL_CATALOG: ReadonlyArray<CatalogEntry> = [
  {
    slug: "claude-haiku-5-5",
    openRouterId: "anthropic/claude-haiku-5-5",
    drivers: ["claudeAgent", "antigravity"],
    profiles: [
      { effort: "low", tier: "fast", costPerTaskUsd: 0.015 },
      { effort: "medium", tier: "fast", costPerTaskUsd: 0.025 },
    ],
    inputPerMTok: 0.1,
    outputPerMTok: 0.5,
    aaIntelligenceIndex: null,
    hardOnly: false,
    sourceUrl: ANTHROPIC_PRICING_SOURCE,
    verifiedAt: "2026-12-14",
  },
  {
    slug: "claude-sonnet-5-6",
    openRouterId: "anthropic/claude-sonnet-5.6",
    drivers: ["claudeAgent", "antigravity"],
    profiles: [
      { effort: "medium", tier: "balanced", costPerTaskUsd: 0.08 },
      { effort: "high", tier: "balanced", costPerTaskUsd: 0.11 },
    ],
    inputPerMTok: 2.0,
    outputPerMTok: 10.0,
    aaIntelligenceIndex: null,
    hardOnly: false,
    sourceUrl: ANTHROPIC_COST_GUIDE_SOURCE,
    verifiedAt: "2026-12-27",
  },
  {
    slug: "claude-sonnet-5-5",
    openRouterId: "anthropic/claude-sonnet-5-5",
    drivers: ["claudeAgent", "antigravity"],
    profiles: [
      { effort: "medium", tier: "balanced", costPerTaskUsd: 0.08 },
      { effort: "high", tier: "balanced", costPerTaskUsd: 0.11 },
    ],
    inputPerMTok: 2.0,
    outputPerMTok: 10.0,
    aaIntelligenceIndex: null,
    hardOnly: false,
    sourceUrl: ANTHROPIC_COST_GUIDE_SOURCE,
    verifiedAt: "2026-12-14",
  },
  {
    slug: "claude-opus-5-6",
    openRouterId: "anthropic/claude-opus-5.6",
    drivers: ["claudeAgent", "antigravity"],
    profiles: [
      { effort: "low", tier: "balanced", costPerTaskUsd: 0.115 },
      { effort: "medium", tier: "strong", costPerTaskUsd: 0.215 },
      { effort: "high", tier: "strong", costPerTaskUsd: 0.295 },
    ],
    inputPerMTok: 4.0,
    outputPerMTok: 20.0,
    aaIntelligenceIndex: null,
    hardOnly: false,
    sourceUrl: ANTHROPIC_COST_GUIDE_SOURCE,
    verifiedAt: "2026-12-27",
  },
  {
    slug: "claude-opus-5-5",
    openRouterId: "anthropic/claude-opus-5-5",
    drivers: ["claudeAgent", "antigravity"],
    profiles: [
      { effort: "low", tier: "balanced", costPerTaskUsd: 0.115 },
      { effort: "medium", tier: "strong", costPerTaskUsd: 0.215 },
      { effort: "high", tier: "strong", costPerTaskUsd: 0.295 },
    ],
    inputPerMTok: 4.0,
    outputPerMTok: 20.0,
    aaIntelligenceIndex: null,
    hardOnly: false,
    sourceUrl: ANTHROPIC_COST_GUIDE_SOURCE,
    verifiedAt: "2026-12-14",
  },
  {
    slug: "claude-fable-5-2",
    openRouterId: "anthropic/claude-fable-5-2",
    drivers: ["claudeAgent"],
    profiles: [
      { effort: "medium", tier: "frontier", costPerTaskUsd: 0.95 },
      { effort: "high", tier: "frontier", costPerTaskUsd: 1.39 },
    ],
    inputPerMTok: 8.0,
    outputPerMTok: 40.0,
    aaIntelligenceIndex: null,
    hardOnly: true,
    sourceUrl: ANTHROPIC_COST_GUIDE_SOURCE,
    verifiedAt: "2026-12-14",
  },
  {
    slug: "gemini-helium",
    openRouterId: null,
    drivers: ["antigravity"],
    profiles: [
      { effort: "low", tier: "fast", costPerTaskUsd: 0.03 },
      { effort: "medium", tier: "balanced", costPerTaskUsd: 0.07 },
    ],
    inputPerMTok: 1.0,
    outputPerMTok: 5.0,
    aaIntelligenceIndex: null,
    hardOnly: false,
    sourceUrl: OPENROUTER_MODELS_SOURCE,
    verifiedAt: "2026-12-21",
  },
  {
    slug: "gemini-4-hydrogen",
    openRouterId: "google/gemini-4-hydrogen",
    drivers: ["antigravity"],
    profiles: [
      { effort: "low", tier: "fast", costPerTaskUsd: 0.04 },
      { effort: "medium", tier: "fast", costPerTaskUsd: 0.06 },
    ],
    inputPerMTok: 1.5,
    outputPerMTok: 7.5,
    aaIntelligenceIndex: 54,
    hardOnly: false,
    sourceUrl: OPENROUTER_MODELS_SOURCE,
    verifiedAt: "2026-12-14",
  },
  {
    slug: "gemini-4-neon",
    openRouterId: "google/gemini-4-neon",
    drivers: ["antigravity"],
    profiles: [
      { effort: "medium", tier: "balanced", costPerTaskUsd: 0.13 },
      { effort: "high", tier: "strong", costPerTaskUsd: 0.22 },
    ],
    inputPerMTok: 3.0,
    outputPerMTok: 15.0,
    aaIntelligenceIndex: 62,
    hardOnly: false,
    sourceUrl: OPENROUTER_MODELS_SOURCE,
    verifiedAt: "2026-12-14",
  },
  {
    slug: "gemini-4-carbon",
    openRouterId: "google/gemini-4-carbon",
    drivers: ["antigravity"],
    profiles: [
      { effort: "medium", tier: "balanced", costPerTaskUsd: 0.18 },
      { effort: "high", tier: "strong", costPerTaskUsd: 0.28 },
    ],
    inputPerMTok: 4.0,
    outputPerMTok: 20.0,
    aaIntelligenceIndex: null,
    hardOnly: false,
    sourceUrl: OPENROUTER_MODELS_SOURCE,
    verifiedAt: "2026-12-14",
  },
  {
    slug: "gpt-6-luna",
    openRouterId: "openai/gpt-6-luna",
    drivers: ["codex"],
    profiles: [
      { effort: "low", tier: "fast", costPerTaskUsd: 0.015 },
      { effort: "medium", tier: "fast", costPerTaskUsd: 0.025 },
    ],
    inputPerMTok: 0.1,
    outputPerMTok: 0.5,
    aaIntelligenceIndex: 28,
    hardOnly: false,
    sourceUrl: OPENROUTER_MODELS_SOURCE,
    verifiedAt: "2026-12-14",
  },
];

export const ROLE_ROUTING_POLICIES = {
  task: { name: "task", minTier: "balanced", maxTier: "frontier", needsPlugin: false },
  "poteto-agent": {
    name: "poteto-agent",
    minTier: "balanced",
    maxTier: "frontier",
    needsPlugin: false,
  },
  supervisor: {
    name: "supervisor",
    minTier: "balanced",
    maxTier: "strong",
    needsPlugin: false,
    needsBackgroundWait: true,
  },
  designer: { name: "designer", minTier: "strong", maxTier: "frontier", needsPlugin: false },
  "egm-bootstrap-orchestrator": {
    name: "egm-bootstrap-orchestrator",
    minTier: "balanced",
    maxTier: "strong",
    needsPlugin: false,
  },
  "blind-mutator": {
    name: "blind-mutator",
    minTier: "balanced",
    maxTier: "balanced",
    needsPlugin: true,
  },
  verifier: { name: "verifier", minTier: "balanced", maxTier: "strong", needsPlugin: false },
  "security-reviewer": {
    name: "security-reviewer",
    minTier: "strong",
    maxTier: "frontier",
    needsPlugin: false,
  },
  sonic: { name: "sonic", minTier: "fast", maxTier: "fast", needsPlugin: false },
  "call-notes": { name: "call-notes", minTier: "fast", maxTier: "fast", needsPlugin: false },
  "call-router": { name: "call-router", minTier: "fast", maxTier: "fast", needsPlugin: false },
  scout: { name: "scout", minTier: "fast", maxTier: "balanced", needsPlugin: false },
  "comment-sicko": {
    name: "comment-sicko",
    minTier: "fast",
    maxTier: "balanced",
    needsPlugin: false,
  },
  reviewer: { name: "reviewer", minTier: "balanced", maxTier: "strong", needsPlugin: false },
  "egm-codebase-details": {
    name: "egm-codebase-details",
    minTier: "balanced",
    maxTier: "strong",
    needsPlugin: false,
  },
  "egm-comprehension": {
    name: "egm-comprehension",
    minTier: "balanced",
    maxTier: "strong",
    needsPlugin: false,
  },
  "egm-implementation-readiness": {
    name: "egm-implementation-readiness",
    minTier: "balanced",
    maxTier: "strong",
    needsPlugin: false,
  },
  "egm-structural": {
    name: "egm-structural",
    minTier: "balanced",
    maxTier: "strong",
    needsPlugin: false,
  },
  "egm-style": { name: "egm-style", minTier: "balanced", maxTier: "strong", needsPlugin: false },
  "egm-synthesizer": {
    name: "egm-synthesizer",
    minTier: "balanced",
    maxTier: "strong",
    needsPlugin: false,
  },
  "egm-design": { name: "egm-design", minTier: "strong", maxTier: "strong", needsPlugin: false },
  "egm-zoom-out": {
    name: "egm-zoom-out",
    minTier: "strong",
    maxTier: "strong",
    needsPlugin: false,
  },
} as const satisfies Record<string, RoleRoutingPolicy>;

const ROLE_ROUTING_POLICY_MAP: ReadonlyMap<string, RoleRoutingPolicy> = new Map(
  Object.entries(ROLE_ROUTING_POLICIES),
);

export function roleRoutingPolicy(role: string): RoleRoutingPolicy {
  return (
    ROLE_ROUTING_POLICY_MAP.get(role) ?? {
      name: role,
      minTier: "balanced",
      maxTier: "strong",
      needsPlugin: true,
    }
  );
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function newestCatalogDate(catalog: ReadonlyArray<CatalogEntry>): string {
  return catalog.reduce(
    (latest, entry) => (entry.verifiedAt > latest ? entry.verifiedAt : latest),
    "1970-01-01",
  );
}

export function catalogAgeDays(verifiedAt: string, nowMs: number): number {
  const parsed = Date.parse(`${verifiedAt}T00:00:00Z`);
  if (Number.isNaN(parsed)) return Number.POSITIVE_INFINITY;
  return Math.max(0, Math.floor((nowMs - parsed) / MS_PER_DAY));
}

export function resolveCatalogFreshness(
  catalog: ReadonlyArray<CatalogEntry>,
  livePricing: LivePricingSnapshot | null,
  nowMs: number,
): CatalogFreshness {
  const verifiedAt = newestCatalogDate(catalog);
  const ageDays = catalogAgeDays(verifiedAt, nowMs);
  if (livePricing !== null) {
    const fetchedMs = Date.parse(livePricing.fetchedAt);
    if (!Number.isNaN(fetchedMs)) {
      const elapsedMs = Math.max(0, nowMs - fetchedMs);
      if (elapsedMs <= LIVE_CACHE_MAX_AGE_MS) {
        return {
          state: "live-fresh",
          fetchedAt: livePricing.fetchedAt,
          ageHours: Math.floor(elapsedMs / (60 * 60 * 1000)),
        };
      }
      return {
        state: "live-stale-cache",
        fetchedAt: livePricing.fetchedAt,
        ageDays: Math.floor(elapsedMs / MS_PER_DAY),
      };
    }
  }
  return {
    state: "offline-curated",
    verifiedAt,
    ageDays,
    stale: ageDays > CATALOG_MAX_AGE_DAYS,
  };
}

export function formatFreshnessTag(
  catalog: ReadonlyArray<CatalogEntry>,
  freshness: CatalogFreshness,
  nowMs: number,
): string {
  const tags: string[] = [];
  if (freshness.state === "live-fresh") {
    tags.push(`prices: live ${freshness.ageHours}h`);
  } else if (freshness.state === "live-stale-cache") {
    tags.push(`stale-prices: ${freshness.ageDays}d, curated fallback`);
  } else {
    tags.push(`prices: curated ${freshness.verifiedAt}`);
  }
  const catAge = catalogAgeDays(newestCatalogDate(catalog), nowMs);
  if (catAge > CATALOG_MAX_AGE_DAYS) {
    tags.push(`stale-catalog: ${catAge}d`);
  }
  return `[${tags.join("; ")}]`;
}
