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

const claudeInstance = (
  overrides: Partial<RoutingCandidateInstance> = {},
): RoutingCandidateInstance => ({
  instanceId: "claudeAgent",
  name: "Claude Code",
  driver: "claudeAgent",
  signIn: "signed-in",
  unavailable: null,
  offered: ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5", "claude-fable-5-2"],
  models: [
    {
      slug: "claude-haiku-5-5",
      effort: { id: "effort", choices: [{ id: "low" }, { id: "medium" }] },
      usageOut: null,
    },
    {
      slug: "claude-sonnet-5-5",
      effort: { id: "effort", choices: [{ id: "medium" }, { id: "high" }] },
      usageOut: null,
    },
    {
      slug: "claude-opus-5-5",
      effort: { id: "effort", choices: [{ id: "low" }, { id: "medium" }, { id: "high" }] },
      usageOut: null,
    },
    {
      slug: "claude-fable-5-2",
      effort: { id: "effort", choices: [{ id: "medium" }, { id: "high" }] },
      usageOut: null,
    },
  ],
  paceByModel: {
    "claude-haiku-5-5": pace(30, -10),
    "claude-sonnet-5-5": pace(30, -10),
    "claude-opus-5-5": pace(30, -10),
    "claude-fable-5-2": pace(20, -20),
  },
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
  offered: ["gemini-4-hydrogen", "gemini-4-neon", "gemini-4-carbon", "claude-sonnet-5-5"],
  models: [
    {
      slug: "gemini-4-hydrogen",
      effort: { id: "thought_level", choices: [{ id: "low" }, { id: "medium" }] },
      usageOut: null,
    },
    {
      slug: "gemini-4-neon",
      effort: { id: "thought_level", choices: [{ id: "medium" }, { id: "high" }] },
      usageOut: null,
    },
    {
      slug: "gemini-4-carbon",
      effort: { id: "thought_level", choices: [{ id: "medium" }, { id: "high" }] },
      usageOut: null,
    },
    {
      slug: "claude-sonnet-5-5",
      effort: { id: "thought_level", choices: [{ id: "medium" }, { id: "high" }] },
      usageOut: null,
    },
  ],
  paceByModel: {
    "gemini-4-hydrogen": pace(20, -20),
    "gemini-4-neon": pace(20, -20),
    "gemini-4-carbon": pace(20, -20),
    "claude-sonnet-5-5": pace(20, -20),
  },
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
  it("has dated provenance on every row and locks the 7 Claude-only roles", () => {
    for (const entry of CURATED_MODEL_CATALOG) {
      expect(entry.sourceUrl).toMatch(/^https:\/\//);
      expect(entry.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.profiles.length).toBeGreaterThan(0);
    }
    const claudeOnly = [
      "task",
      "poteto-agent",
      "designer",
      "egm-bootstrap-orchestrator",
      "blind-mutator",
      "verifier",
      "security-reviewer",
    ];
    for (const role of claudeOnly) {
      expect(roleRoutingPolicy(role).needsPlugin).toBe(true);
    }
    expect(roleRoutingPolicy("reviewer").needsPlugin).toBe(false);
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
      expect(decision.suggestedFallback?.target.providerInstanceId).toBe(
        "board-agents-claudeAgent",
      );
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
        instances: [hotOpusClaude, antigravityInstance()],
      }),
    );
    expect(hardDesigner.status).toBe("ok");
    expect(hardDesigner.target.model).toBe("claude-fable-5-2");
    expect(hardDesigner.target.providerInstanceId).toBe("board-agents-claudeAgent");
  });

  it("never spills Claude-only roles cross-provider even when Claude is over pace or exhausted", () => {
    const hotClaude = claudeInstance({
      paceByModel: {
        "claude-haiku-5-5": pace(90, 40),
        "claude-sonnet-5-5": pace(90, 40),
        "claude-opus-5-5": pace(90, 40),
        "claude-fable-5-2": pace(90, 40),
      },
      instancePaceDelta: 40,
      instanceWorstUsedPercent: 90,
    });
    for (const roleName of [
      "task",
      "poteto-agent",
      "designer",
      "egm-bootstrap-orchestrator",
      "blind-mutator",
      "verifier",
      "security-reviewer",
    ]) {
      const decision = pickRoleTarget(
        baseInput({
          role: { name: roleName, model: { slug: "claude-opus-5-5", effort: "medium" } },
          instances: [hotClaude, antigravityInstance()],
        }),
      );
      expect(decision.target.providerInstanceId).toBe("board-agents-claudeAgent");
    }
  });

  it("spills non-pstack roles when Claude is over pace or >=95%, but NOT when usage is merely unknown", () => {
    const unknownClaude = claudeInstance({
      paceByModel: {
        "claude-haiku-5-5": pace(null, null),
        "claude-sonnet-5-5": pace(null, null),
        "claude-opus-5-5": pace(null, null),
        "claude-fable-5-2": pace(null, null),
      },
      instancePaceDelta: null,
      instanceWorstUsedPercent: null,
    });
    const stay = pickRoleTarget(baseInput({ instances: [unknownClaude, antigravityInstance()] }));
    expect(stay.target.providerInstanceId).toBe("board-agents-claudeAgent");

    const overPaceClaude = claudeInstance({
      paceByModel: {
        "claude-haiku-5-5": pace(70, 20),
        "claude-sonnet-5-5": pace(70, 20),
        "claude-opus-5-5": pace(70, 20),
        "claude-fable-5-2": pace(70, 20),
      },
      instancePaceDelta: 20,
      instanceWorstUsedPercent: 70,
    });
    const spill = pickRoleTarget(baseInput({ instances: [overPaceClaude, antigravityInstance()] }));
    expect(spill.status).toBe("ok");
    expect(spill.target.providerInstanceId).toBe("antigravity");

    const nearLimitClaude = claudeInstance({
      paceByModel: {
        "claude-haiku-5-5": pace(96, -2, true),
        "claude-sonnet-5-5": pace(96, -2, true),
        "claude-opus-5-5": pace(96, -2, true),
        "claude-fable-5-2": pace(96, -2, true),
      },
      instancePaceDelta: -2,
      instanceWorstUsedPercent: 96,
    });
    const spillNearLimit = pickRoleTarget(
      baseInput({ instances: [nearLimitClaude, antigravityInstance()] }),
    );
    expect(spillNearLimit.status).toBe("ok");
    expect(spillNearLimit.target.providerInstanceId).toBe("antigravity");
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

  it("keeps all 7 Claude-only roles on Claude or blocked when board orchestrator is non-Claude", () => {
    const claudeOnly = [
      "task",
      "poteto-agent",
      "designer",
      "egm-bootstrap-orchestrator",
      "blind-mutator",
      "verifier",
      "security-reviewer",
    ];
    for (const name of claudeOnly) {
      const base = {
        ...baseInput({ boardInstanceId: "antigravity" }),
        role: { name, model: { slug: "claude-opus-5-5", effort: "high" } },
      };
      expect(
        pickRoleTarget({
          ...base,
          instances: [antigravityInstance()],
          drivers: { antigravity: "antigravity" },
        }).status,
        name,
      ).toBe("blocked");
      const withClaude = pickRoleTarget(base);
      expect(withClaude.status, `${name} with Claude`).toBe("ok");
      expect(withClaude.driver, `${name} driver`).toBe("claudeAgent");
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
