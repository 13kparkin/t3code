import {
  CATALOG_MAX_AGE_DAYS,
  catalogAgeDays,
  type CatalogEntry,
  type CatalogFreshness,
  type EffortProfile,
  formatFreshnessTag,
  newestCatalogDate,
  resolveCatalogFreshness,
  roleRoutingPolicy,
  type TicketComplexity,
  TIER_RANK,
} from "./routingCatalog";
import {
  childInstanceId,
  claudeCanSpill,
  computeWindowPace,
  effectiveCostPerTask,
  HARD_LIMIT_PERCENT,
  layerLabel,
  paceBucket,
  type PaceReading,
  type ParsedStandingRules,
  parseStandingRules,
  type RoutingCandidateInstance,
  type RoutingCandidateModel,
  type RoutingDecision,
  type RoutingInput,
  type RoutingLayer,
  type RoutingRoleSpec,
  type RoutingTarget,
  type RoutingTargetOverride,
  ruleMatches,
  runProblem,
  StandingRule,
  StandingRuleMatch,
  type StandingRuleProblem,
  type SuggestedFallback,
  targetOn,
  TicketRoutingOverride,
  UNKNOWN_PACE,
  type WindowPaceInput,
} from "./routingRules";

export {
  computeWindowPace,
  HARD_LIMIT_PERCENT,
  layerLabel,
  type PaceReading,
  type ParsedStandingRules,
  parseStandingRules,
  type RoutingCandidateInstance,
  type RoutingCandidateModel,
  type RoutingDecision,
  type RoutingInput,
  type RoutingLayer,
  type RoutingRoleSpec,
  type RoutingTarget,
  type RoutingTargetOverride,
  StandingRule,
  StandingRuleMatch,
  type StandingRuleProblem,
  type SuggestedFallback,
  TicketRoutingOverride,
  type WindowPaceInput,
};

interface ScoredCandidate {
  readonly instance: RoutingCandidateInstance;
  readonly entry: CatalogEntry;
  readonly profile: EffortProfile;
  readonly pace: PaceReading;
  readonly bucket: 0 | 1 | 2;
  readonly costUsd: number;
  readonly target: RoutingTarget;
}

interface AutomaticPickResult {
  readonly decision: RoutingDecision | null;
  readonly alternatives: ReadonlyArray<string>;
}

const COMPLEXITY_BASE = {
  simple: 0,
  standard: 1,
  hard: 2,
} as const satisfies Record<TicketComplexity, number>;

function pickAutomatic(
  input: RoutingInput,
  freshness: CatalogFreshness,
  stalenessNote: string | null,
): AutomaticPickResult {
  const policy = roleRoutingPolicy(input.role.name);
  const minRank = TIER_RANK[policy.minTier];
  const maxRank = TIER_RANK[policy.maxTier];
  const requiredRank = Math.min(maxRank, Math.max(minRank, COMPLEXITY_BASE[input.complexity]));
  const allowFrontier = input.complexity === "hard" && policy.maxTier === "frontier";
  const boardInstance = input.instances.find((entry) => entry.instanceId === input.boardInstanceId);
  const boardIsClaude =
    input.boardInstanceId !== null && input.drivers[input.boardInstanceId] === "claudeAgent";
  const claudeInstance = boardIsClaude
    ? boardInstance
    : input.instances.find((entry) => entry.driver === "claudeAgent");
  const claudeInstanceId = claudeInstance?.instanceId ?? null;
  const allowSpillover =
    !policy.needsPlugin &&
    claudeCanSpill(claudeInstance, input.drivers, claudeInstanceId, input.nowMs);

  const matchingDenies = input.standingRules.filter(
    (rule) =>
      rule.kind !== "pin" &&
      ruleMatches(rule.match, input.role.name, input.complexity, input.ticketKey),
  );

  const eligible: ScoredCandidate[] = [];
  const excluded: string[] = [];

  for (const instance of input.instances) {
    if (policy.needsPlugin && instance.driver !== "claudeAgent") {
      excluded.push(`${instance.instanceId} (claude-only role)`);
      continue;
    }
    if (claudeInstance !== undefined && instance.driver !== "claudeAgent" && !allowSpillover) {
      excluded.push(`${instance.instanceId} (Claude under pace or unknown)`);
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
      if (!entry.drivers.some((driver) => driver === instance.driver)) continue;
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
      const supportedEfforts =
        instance.models
          .find((model) => model.slug === entry.slug)
          ?.effort?.choices.map((c) => c.id) ?? null;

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
  if (pool.length === 0) return { decision: null, alternatives: excluded };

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
  const alternatives = [
    ...pool
      .slice(1, 4)
      .map(
        (c) =>
          `${c.instance.instanceId}/${c.entry.slug}@${c.profile.effort} ($${c.costUsd.toFixed(3)}, ${c.pace.summary})`,
      ),
    ...excluded.slice(0, 3),
  ];
  const claudeDelta = claudeInstance?.instancePaceDelta;
  const spillNote =
    claudeInstance !== undefined && best.instance.driver !== "claudeAgent"
      ? `spillover from Claude (${claudeDelta != null ? `pace ${claudeDelta > 0 ? "+" : ""}${claudeDelta}%` : "unavailable/limit"}), `
      : "";
  const downgradeNote = downgraded ? "downgraded: no candidate met target tier, " : "";
  return {
    decision: {
      status: "ok",
      layer: { layer: 3, kind: "automatic" },
      target: best.target,
      driver: best.instance.driver,
      reason: `${downgradeNote}${spillNote}${best.profile.tier} tier, ${best.pace.summary}, est $${best.costUsd.toFixed(3)}/task`,
      alternatives,
      freshness,
      stalenessNote,
    },
    alternatives,
  };
}

const blockedDecision = (
  layer: RoutingLayer,
  target: RoutingTarget,
  driver: string | null,
  reason: string,
  alternatives: ReadonlyArray<string>,
  freshness: CatalogFreshness,
  stalenessNote: string | null,
  suggestedFallback: SuggestedFallback | null,
): RoutingDecision => ({
  status: "blocked",
  layer,
  target,
  driver,
  reason,
  alternatives,
  freshness,
  stalenessNote,
  suggestedFallback,
});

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
      return blockedDecision(
        layer,
        {},
        null,
        "No provider is running to check the model against.",
        [],
        freshness,
        null,
        null,
      );
    }
    const problem = runProblem(find(id), id, pick.model, input.nowMs);
    const target = targetOn(input.instances, input.drivers, id, pick.model, pick.effort);
    const driver = input.drivers[id] ?? null;
    if (problem !== null) {
      return blockedDecision(layer, target, driver, problem, [], freshness, null, null);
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
    return blockedDecision(
      layer,
      {},
      null,
      "No provider is running to check the override against.",
      autoPreview?.alternatives ?? [],
      freshness,
      stalenessNote,
      suggestedFallback,
    );
  }
  const driver = input.drivers[id] ?? null;
  const target = targetOn(input.instances, input.drivers, id, override.model, override.effort);
  const problem = runProblem(
    input.instances.find((entry) => entry.instanceId === id),
    id,
    override.model,
    input.nowMs,
  );
  if (problem !== null) {
    return blockedDecision(
      layer,
      target,
      driver,
      problem,
      autoPreview?.alternatives ?? [],
      freshness,
      stalenessNote,
      suggestedFallback,
    );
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
    return resolveStatic(input, freshness);
  }
  const catalogStale =
    catalogAgeDays(newestCatalogDate(input.catalog), input.nowMs) > CATALOG_MAX_AGE_DAYS;
  const stalenessNote =
    freshness.state === "live-stale-cache" || catalogStale
      ? formatFreshnessTag(input.catalog, freshness, input.nowMs)
      : null;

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

  const auto = pickAutomatic(input, freshness, stalenessNote);
  if (auto.decision !== null) return auto.decision;

  const fallbackPin = input.boardPin ?? input.allBoardsPin;
  if (fallbackPin !== undefined) {
    const scope = input.boardPin !== undefined ? "board" : "all-boards";
    const layer: RoutingLayer = { layer: 4, kind: "settings-fallback", scope };
    const id = fallbackPin.instanceId ?? input.boardInstanceId;
    if (id !== null) {
      const problem = runProblem(
        input.instances.find((entry) => entry.instanceId === id),
        id,
        fallbackPin.model,
        input.nowMs,
      );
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
