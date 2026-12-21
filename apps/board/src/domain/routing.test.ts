import { describe, expect, it } from "vite-plus/test";

import {
  computeWindowPace,
  type PaceReading,
  parseStandingRules,
  pickRoleTarget,
  type RoutingCandidateInstance,
  type RoutingInput,
} from "./routing";
import {
  CURATED_MODEL_CATALOG,
  type LivePricingSnapshot,
  roleRoutingPolicy,
} from "./routingCatalog";

const NOW_MS = Date.parse("2026-12-19T12:00:00Z");

const pace = (
  worstUsedPercent: number | null,
  paceDelta: number | null,
  nearLimit = false,
): PaceReading => ({
  worstUsedPercent,
  paceDelta,
  nearLimit,
  resetsAt: null,
  summary:
    paceDelta === null
      ? "usage unknown"
      : `${worstUsedPercent ?? 0}% vs ${(worstUsedPercent ?? 0) - paceDelta}% pace`,
});

const uniformPace = (slugs: ReadonlyArray<string>, reading: PaceReading) =>
  Object.fromEntries(slugs.map((slug) => [slug, reading]));

const CLAUDE_SLUGS = [
  "claude-haiku-5-5",
  "claude-sonnet-5-5",
  "claude-opus-5-5",
  "claude-fable-5-2",
];
const AGY_SLUGS = ["gemini-4-hydrogen", "gemini-4-neon", "gemini-4-carbon", "claude-sonnet-5-5"];

const modelDef = (slug: string, id: string, choices: ReadonlyArray<string>) => ({
  slug,
  effort: { id, choices: choices.map((choice) => ({ id: choice })) },
  usageOut: null,
});

const claudeInstance = (
  overrides: Partial<RoutingCandidateInstance> = {},
): RoutingCandidateInstance => ({
  instanceId: "claudeAgent",
  name: "Claude Code",
  driver: "claudeAgent",
  signIn: "signed-in",
  unavailable: null,
  offered: CLAUDE_SLUGS,
  models: [
    modelDef("claude-haiku-5-5", "effort", ["low", "medium"]),
    modelDef("claude-sonnet-5-5", "effort", ["medium", "high"]),
    modelDef("claude-opus-5-5", "effort", ["low", "medium", "high"]),
    modelDef("claude-fable-5-2", "effort", ["medium", "high"]),
  ],
  paceByModel: { ...uniformPace(CLAUDE_SLUGS, pace(30, -10)), "claude-fable-5-2": pace(20, -20) },
  instancePaceDelta: -10,
  instanceWorstUsedPercent: 30,
  ...overrides,
});

const antigravityInstance = (
  overrides: Partial<RoutingCandidateInstance> = {},
): RoutingCandidateInstance => ({
  instanceId: "antigravity",
  name: "Antigravity",
  driver: "antigravity",
  signIn: "signed-in",
  unavailable: null,
  offered: AGY_SLUGS,
  models: [
    modelDef("gemini-4-hydrogen", "thought_level", ["low", "medium"]),
    modelDef("gemini-4-neon", "thought_level", ["medium", "high"]),
    modelDef("gemini-4-carbon", "thought_level", ["medium", "high"]),
    modelDef("claude-sonnet-5-5", "thought_level", ["medium", "high"]),
  ],
  paceByModel: uniformPace(AGY_SLUGS, pace(20, -20)),
  instancePaceDelta: -20,
  instanceWorstUsedPercent: 20,
  ...overrides,
});

const baseInput = (overrides: Partial<RoutingInput> = {}): RoutingInput => ({
  role: { name: "reviewer", model: { slug: "claude-sonnet-5-5", effort: "medium" } },
  complexity: "standard",
  ticketKey: "T-243",
  ticketOverride: undefined,
  standingRules: [],
  boardPin: undefined,
  allBoardsPin: undefined,
  autoRouting: true,
  boardInstanceId: "claudeAgent",
  instances: [claudeInstance(), antigravityInstance()],
  drivers: { claudeAgent: "claudeAgent", antigravity: "antigravity" },
  catalog: CURATED_MODEL_CATALOG,
  livePricing: null,
  nowMs: NOW_MS,
  ...overrides,
});

describe("curated model catalog", () => {
  it("has dated provenance on every row, includes gemini-helium, and locks only blind-mutator to Claude", () => {
    for (const entry of CURATED_MODEL_CATALOG) {
      expect(entry.sourceUrl).toMatch(/^https:\/\//);
      expect(entry.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.profiles.length).toBeGreaterThan(0);
    }
    const helium = CURATED_MODEL_CATALOG.find((entry) => entry.slug === "gemini-helium");
    expect(helium).toMatchObject({
      slug: "gemini-helium",
      openRouterId: null,
      drivers: ["antigravity"],
      hardOnly: false,
      verifiedAt: "2026-12-21",
    });
    expect(roleRoutingPolicy("blind-mutator").needsPlugin).toBe(true);
    for (const role of [
      "task",
      "poteto-agent",
      "designer",
      "egm-bootstrap-orchestrator",
      "verifier",
      "security-reviewer",
      "reviewer",
    ]) {
      expect(roleRoutingPolicy(role).needsPlugin).toBe(false);
    }
    expect(roleRoutingPolicy("sonic").maxTier).toBe("fast");
  });
});

describe("computeWindowPace", () => {
  it("computes linear elapsed pace along reset clock and returns null when missing", () => {
    const halfElapsed = computeWindowPace(
      {
        usedPercent: 60,
        resetsAt: new Date(NOW_MS + 50 * 60_000).toISOString(),
        windowDurationMins: 100,
      },
      NOW_MS,
    );
    expect(halfElapsed).toEqual({ pacePercent: 50, deltaPercent: 10 });
    expect(computeWindowPace({ usedPercent: 20 }, NOW_MS)).toBeNull();
  });
});

describe("pickRoleTarget precedence (q-T-243-design)", () => {
  it("restores exact static Settings -> built-in behavior when autoRouting is OFF and ignores L1/L2 overrides", () => {
    const decision = pickRoleTarget(
      baseInput({
        autoRouting: false,
        ticketOverride: { target: { model: "claude-opus-5-5", effort: "high" } },
        standingRules: [
          {
            id: "pin-haiku",
            kind: "pin",
            match: { roles: ["reviewer"] },
            target: { model: "claude-haiku-5-5", effort: "low" },
            note: "test",
          },
        ],
        boardPin: { model: "claude-opus-5-5", effort: "medium" },
      }),
    );
    expect(decision.status).toBe("ok");
    expect(decision.layer.kind).toBe("pinned-board");
    expect(decision.target).toEqual({
      providerInstanceId: "board-agents-claudeAgent",
      model: "claude-opus-5-5",
      options: { effort: "medium" },
    });
  });

  it("lets automatic routing win over Settings models when autoRouting is ON", () => {
    const decision = pickRoleTarget(
      baseInput({
        autoRouting: true,
        role: { name: "scout", model: { slug: "claude-sonnet-5-5", effort: "medium" } },
        complexity: "simple",
        boardPin: { model: "claude-opus-5-5", effort: "high" },
        allBoardsPin: { model: "claude-opus-5-5", effort: "medium" },
      }),
    );
    expect(decision.status).toBe("ok");
    expect(decision.layer.kind).toBe("automatic");
    expect(decision.target.model).toBe("claude-haiku-5-5");
  });

  it("applies Layer 1 ticket override before Layer 2 standing rule and Layer 3 automatic", () => {
    const decision = pickRoleTarget(
      baseInput({
        ticketOverride: {
          roles: { reviewer: { model: "claude-opus-5-5", effort: "high" } },
          reason: "operator requested deep review",
        },
        standingRules: [
          {
            id: "rule-1",
            kind: "pin",
            match: { roles: ["reviewer"] },
            target: { model: "claude-sonnet-5-5", effort: "medium" },
            note: "rule pin",
          },
        ],
      }),
    );
    expect(decision.status).toBe("ok");
    expect(decision.layer).toEqual({
      layer: 1,
      kind: "ticket-override",
      ticketKey: "T-243",
    });
    expect(decision.target.model).toBe("claude-opus-5-5");
  });

  it("applies Layer 2 standing rule before Layer 3 automatic", () => {
    const decision = pickRoleTarget(
      baseInput({
        standingRules: [
          {
            id: "sec-opus",
            kind: "pin",
            match: { roles: ["reviewer"] },
            target: { model: "claude-opus-5-5", effort: "high" },
            note: "always Opus",
          },
        ],
      }),
    );
    expect(decision.status).toBe("ok");
    expect(decision.layer).toEqual({ layer: 2, kind: "standing-rule", ruleId: "sec-opus" });
    expect(decision.target.model).toBe("claude-opus-5-5");
  });

  it("uses Layer 4 Settings model as logged fallback only when automatic routing has zero runnable candidates", () => {
    const exhaustedClaude = claudeInstance({
      paceByModel: {
        "claude-haiku-5-5": pace(99, 50, true),
        "claude-sonnet-5-5": pace(99, 50, true),
        "claude-opus-5-5": pace(99, 50, true),
        "claude-fable-5-2": pace(99, 50, true),
      },
      instanceWorstUsedPercent: 99,
      instancePaceDelta: 50,
    });
    const decision = pickRoleTarget(
      baseInput({
        role: { name: "task", model: { slug: "claude-sonnet-5-5", effort: "medium" } },
        instances: [exhaustedClaude],
        boardPin: { model: "claude-sonnet-5-5", effort: "medium" },
      }),
    );
    expect(decision.status).toBe("ok");
    expect(decision.layer).toEqual({ layer: 4, kind: "settings-fallback", scope: "board" });
    expect(decision.reason).toContain("no runnable candidate");
  });

  it("blocks an unrunnable Layer 1 override without silently switching and provides suggestedFallback", () => {
    const decision = pickRoleTarget(
      baseInput({
        ticketOverride: {
          target: { instanceId: "missing-provider", model: "some-model" },
        },
      }),
    );
    expect(decision.status).toBe("blocked");
    if (decision.status === "blocked") {
      expect(decision.layer.kind).toBe("ticket-override");
      expect(decision.target.providerInstanceId).toBe("missing-provider");
      expect(decision.suggestedFallback).not.toBeNull();
      expect(decision.suggestedFallback?.target.providerInstanceId).toBe("antigravity");
    }
  });
});

describe("automatic routing rules (AC1-AC5)", () => {
  it("bars Fable unless complexity is hard and caps sonic at fast", () => {
    const standardReviewer = pickRoleTarget(
      baseInput({
        complexity: "standard",
        role: { name: "reviewer", model: { slug: "claude-sonnet-5-5", effort: "medium" } },
      }),
    );
    expect(standardReviewer.target.model).not.toBe("claude-fable-5-2");

    const hardSonic = pickRoleTarget(
      baseInput({
        complexity: "hard",
        role: { name: "sonic", model: { slug: "claude-haiku-5-5", effort: "low" } },
      }),
    );
    expect(hardSonic.target.model).toBe("claude-haiku-5-5");

    const hotOpusClaude = claudeInstance({
      paceByModel: {
        "claude-haiku-5-5": pace(85, 30),
        "claude-sonnet-5-5": pace(85, 30),
        "claude-opus-5-5": pace(85, 30),
        "claude-fable-5-2": pace(10, -20),
      },
      instancePaceDelta: 30,
      instanceWorstUsedPercent: 85,
    });
    const hardDesigner = pickRoleTarget(
      baseInput({
        complexity: "hard",
        role: { name: "designer", model: { slug: "claude-opus-5-5", effort: "high" } },
        instances: [hotOpusClaude],
      }),
    );
    expect(hardDesigner.status).toBe("ok");
    expect(hardDesigner.target.model).toBe("claude-fable-5-2");
    expect(hardDesigner.target.providerInstanceId).toBe("board-agents-claudeAgent");
  });

  it("keeps blind-mutator on Claude even when Claude is over pace and lets other roles compete cross-provider", () => {
    const hotClaude = claudeInstance({
      paceByModel: uniformPace(CLAUDE_SLUGS, pace(90, 40)),
      instancePaceDelta: 40,
      instanceWorstUsedPercent: 90,
    });
    const blindDecision = pickRoleTarget(
      baseInput({
        role: { name: "blind-mutator", model: { slug: "claude-sonnet-5-5", effort: "medium" } },
        instances: [hotClaude, antigravityInstance()],
      }),
    );
    expect(blindDecision.target.providerInstanceId).toBe("board-agents-claudeAgent");

    for (const roleName of [
      "task",
      "poteto-agent",
      "designer",
      "egm-bootstrap-orchestrator",
      "verifier",
      "security-reviewer",
    ]) {
      const decision = pickRoleTarget(
        baseInput({
          role: { name: roleName, model: { slug: "claude-opus-5-5", effort: "medium" } },
          instances: [hotClaude, antigravityInstance()],
        }),
      );
      expect(decision.target.providerInstanceId, roleName).toBe("antigravity");
    }
  });

  it("lets gemini-helium and other providers compete directly even when Claude is under pace or unknown", () => {
    const heliumAgy = antigravityInstance({
      offered: ["gemini-helium", "gemini-4-neon"],
      models: [
        modelDef("gemini-helium", "thought_level", ["low", "medium"]),
        modelDef("gemini-4-neon", "thought_level", ["medium", "high"]),
      ],
      paceByModel: uniformPace(["gemini-helium", "gemini-4-neon"], pace(20, -20)),
    });
    const underPaceTask = pickRoleTarget(
      baseInput({
        role: { name: "task", model: { slug: "claude-sonnet-5-5", effort: "medium" } },
        instances: [claudeInstance(), heliumAgy],
      }),
    );
    expect(underPaceTask.status).toBe("ok");
    expect(underPaceTask.target).toEqual({
      providerInstanceId: "antigravity",
      model: "gemini-helium",
      options: { thought_level: "medium" },
    });

    const unknownClaude = claudeInstance({
      paceByModel: uniformPace(CLAUDE_SLUGS, pace(null, null)),
      instancePaceDelta: null,
      instanceWorstUsedPercent: null,
    });
    const unknownReviewer = pickRoleTarget(baseInput({ instances: [unknownClaude, heliumAgy] }));
    expect(unknownReviewer.status).toBe("ok");
    expect(unknownReviewer.target.providerInstanceId).toBe("antigravity");
    expect(unknownReviewer.target.model).toBe("gemini-helium");
    expect(unknownReviewer.reason).not.toContain("spillover");
  });

  it("ignores expired usageOut windows during automatic routing (AC9)", () => {
    const expiredClaude = claudeInstance({
      models: claudeInstance().models.map((model) => ({
        ...model,
        usageOut: { resetsAt: new Date(NOW_MS - 60_000).toISOString() },
      })),
    });
    const decision = pickRoleTarget(baseInput({ instances: [expiredClaude] }));
    expect(decision.status).toBe("ok");
    expect(decision.target.providerInstanceId).toBe("board-agents-claudeAgent");
  });

  it("marks stale live price cache (>7d) and stale curated catalog (>60d) and formats 5-col decisions.tsv", () => {
    const staleCache: LivePricingSnapshot = {
      schemaVersion: 1,
      fetchedAt: "2026-12-01T00:00:00Z",
      etag: null,
      models: {},
    };
    const decision = pickRoleTarget(
      baseInput({
        livePricing: staleCache,
        nowMs: Date.parse("2027-03-01T00:00:00Z"),
      }),
    );
    expect(decision.stalenessNote).toContain("stale-prices:");
    expect(decision.stalenessNote).toContain("stale-catalog:");
  });

  it("reports stale-catalog even when OpenRouter cache is live-fresh", () => {
    const futureMs = Date.parse("2027-03-15T00:00:00Z");
    const freshCache: LivePricingSnapshot = {
      schemaVersion: 1,
      fetchedAt: new Date(futureMs - 60_000).toISOString(),
      etag: '"fresh"',
      models: {},
    };
    const decision = pickRoleTarget(baseInput({ livePricing: freshCache, nowMs: futureMs }));
    expect(decision.freshness.state).toBe("live-fresh");
    expect(decision.stalenessNote).toContain("stale-catalog:");
  });

  it("blocks blind-mutator without Claude while allowing other roles on Antigravity", () => {
    const agyOnly = baseInput({
      boardInstanceId: "antigravity",
      instances: [antigravityInstance()],
      drivers: { antigravity: "antigravity" },
    });
    expect(
      pickRoleTarget({
        ...agyOnly,
        role: { name: "blind-mutator", model: { slug: "claude-sonnet-5-5", effort: "medium" } },
      }).status,
    ).toBe("blocked");
    expect(
      pickRoleTarget({
        ...baseInput({ boardInstanceId: "antigravity" }),
        role: { name: "blind-mutator", model: { slug: "claude-sonnet-5-5", effort: "medium" } },
      }).driver,
    ).toBe("claudeAgent");

    for (const name of [
      "task",
      "poteto-agent",
      "designer",
      "egm-bootstrap-orchestrator",
      "verifier",
      "security-reviewer",
    ]) {
      const decision = pickRoleTarget({
        ...agyOnly,
        role: { name, model: { slug: "claude-opus-5-5", effort: "high" } },
      });
      expect(decision.status, name).toBe("ok");
      expect(decision.driver, name).toBe("antigravity");
    }
  });
});

describe("parseStandingRules", () => {
  it("parses valid rules inside fenced routing blocks and reports malformed lines", () => {
    const md = [
      "# Preferences",
      "Some prose outside.",
      "```routing",
      '{"id":"r1","kind":"forbid_provider","match":{"roles":["reviewer"]},"provider":"codex","note":"no codex"}',
      '{"id":"bad","kind":"bogus"}',
      "```",
    ].join("\n");
    const parsed = parseStandingRules(md);
    expect(parsed.rules).toHaveLength(1);
    expect(parsed.rules[0]?.id).toBe("r1");
    expect(parsed.problems).toHaveLength(1);
    expect(parsed.problems[0]?.line).toBe(5);
  });
});
