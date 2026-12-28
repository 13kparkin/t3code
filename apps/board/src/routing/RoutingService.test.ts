import { ServerProvider } from "@t3tools/contracts/server";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { withRuns } from "../domain/roleRegistry";
import {
  parseRegistryDescriptions,
  registryText,
  resolveRoles,
  rolesWithDescriptions,
} from "../orchestrator/boardRoles";
import { pickableInstances } from "../providers/providers";
import { RoutingService } from "./index";

const context = {
  instances: [
    {
      instanceId: "claudeAgent",
      name: "Claude Code",
      signIn: "signed-in",
      unavailable: null,
      offered: ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"],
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
      ],
    },
  ],
  drivers: { claudeAgent: "claudeAgent" },
  boardInstanceId: "claudeAgent",
  nowMs: Date.parse("2026-12-19T12:00:00Z"),
};

const roles = rolesWithDescriptions(new Map());

const NOW = Date.parse("2026-12-27T12:00:00.000Z");
const decodeProvider = Schema.decodeUnknownSync(ServerProvider);

const provider = (
  instanceId: string,
  slugs: ReadonlyArray<string>,
  usedByWindow: Readonly<Record<string, number>> = {},
) =>
  decodeProvider({
    instanceId,
    driver: instanceId,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-27T11:00:00.000Z",
    models: slugs.map((slug) => ({
      slug,
      name: slug,
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: "effort",
            label: "Effort",
            type: "select",
            options: ["low", "medium", "high"].map((id) => ({ id, label: id })),
          },
        ],
      },
    })),
    usageLimits: {
      checkedAt: "2026-12-27T11:00:00.000Z",
      windows: Object.entries(usedByWindow).map(([id, usedPercent]) => ({
        id,
        kind: "session",
        label: id,
        usedPercent,
        resetsAt: "2026-12-27T15:00:00.000Z",
        windowDurationMins: 300,
      })),
    },
  });

const autoRegistry = (providers: ReadonlyArray<ServerProvider>) =>
  new RoutingService().resolveBoard({
    board: {
      roleTargets: {},
      roleDefaults: {},
      preferCloud: false,
      autoRouting: true,
      autoRoutingDefault: false,
    },
    roles,
    context: {
      instances: pickableInstances(providers, NOW),
      drivers: Object.fromEntries(providers.map((entry) => [entry.instanceId, entry.driver])),
      boardInstanceId: providers[0]?.instanceId ?? null,
      nowMs: NOW,
    },
    providers,
    tickets: [],
    preferencesMd: null,
    livePricing: null,
  }).registryMarkdown;

const AGY_SLUGS = ["gemini-helium", "gemini-4-neon", "claude-sonnet-5-5", "claude-opus-5-5"];

describe("Antigravity quota pools", () => {
  it("keeps routing Gemini models on Antigravity while its Claude and GPT pool is used up", () => {
    const registry = autoRegistry([
      provider("antigravity", AGY_SLUGS, { "gemini-5h": 20, "3p-5h": 30, "3p-weekly": 100 }),
    ]);
    expect(registry).toContain('"providerInstanceId":"antigravity","model":"gemini-');
    expect(registry).not.toContain('"providerInstanceId":"antigravity","model":"claude-');
  });

  it("keeps routing Claude models on Antigravity while its Gemini pool is used up", () => {
    const registry = autoRegistry([
      provider("antigravity", AGY_SLUGS, { "gemini-weekly": 100, "3p-5h": 20 }),
    ]);
    expect(registry).toContain('"providerInstanceId":"antigravity","model":"claude-');
    expect(registry).not.toContain('"providerInstanceId":"antigravity","model":"gemini-');
  });
});

describe("catalog order", () => {
  it("picks the newer of two equally priced models", () => {
    const registry = autoRegistry([
      provider("claudeAgent", ["claude-opus-5-5", "claude-opus-5-6", "claude-haiku-5-5"]),
    ]);
    expect(registry).toContain('"model":"claude-opus-5-6"');
    expect(registry).not.toContain('"model":"claude-opus-5-5"');
  });
});

describe("RoutingService", () => {
  it("produces byte-identical legacy registry when autoRouting is OFF even with ticket and standing overrides", () => {
    const routingService = new RoutingService();
    const board = {
      roleTargets: { reviewer: { model: "claude-opus-5-5", effort: "high" } },
      roleDefaults: {},
      preferCloud: false,
      autoRouting: false,
      autoRoutingDefault: false,
    };
    const result = routingService.resolveBoard({
      board,
      roles,
      context,
      providers: [],
      tickets: [
        {
          key: "T-1",
          title: "Test",
          stage: "building",
          routingOverride: { target: { model: "claude-haiku-5-5", effort: "low" } },
        },
      ],
      preferencesMd:
        '```routing\n{"id":"p1","kind":"pin","match":{"roles":["reviewer"]},"target":{"model":"claude-haiku-5-5"},"note":"x"}\n```',
      livePricing: null,
    });

    const legacy = registryText(
      resolveRoles(roles, { board: board.roleTargets, allBoards: board.roleDefaults }, context),
      false,
    );
    expect(result.autoRouting).toBe(false);
    expect(result.registryMarkdown).toBe(legacy);
  });

  it("renders 7-column primary table compatible with withRuns plus complexity and ticket sections when ON", () => {
    const routingService = new RoutingService();
    const result = routingService.resolveBoard({
      board: {
        roleTargets: {},
        roleDefaults: {},
        preferCloud: false,
        autoRouting: true,
        autoRoutingDefault: false,
      },
      roles,
      context,
      providers: [],
      tickets: [
        {
          key: "T-243",
          title: "Routing",
          stage: "building",
          complexity: "hard",
          routingOverride: {
            roles: { reviewer: { model: "claude-opus-5-5", effort: "high" } },
          },
        },
      ],
      preferencesMd: '```routing\n{"broken":true}\n```',
      livePricing: null,
    });

    expect(result.autoRouting).toBe(true);
    expect(result.registryMarkdown).toContain("Automatic routing: on");
    expect(result.registryMarkdown).toContain("## Targets by complexity");
    expect(result.registryMarkdown).toContain("## Ticket overrides");
    expect(result.registryMarkdown).toContain("## Standing rule diagnostics");
    const flipped = withRuns(result.registryMarkdown, true, { claudeAgent: "claudeAgent" });
    expect(flipped).toContain("| `cloud` |");
    const descriptions = parseRegistryDescriptions(result.registryMarkdown);
    expect(descriptions.get("reviewer")).not.toContain("providerInstanceId");
  });

  it("emits ticketPrefix standing rules, combined target+roles overrides, per-complexity layers, and flips Runs on Ticket overrides", () => {
    const routingService = new RoutingService();
    const result = routingService.resolveBoard({
      board: {
        roleTargets: {},
        roleDefaults: {},
        preferCloud: false,
        autoRouting: true,
        autoRoutingDefault: false,
      },
      roles,
      context,
      providers: [],
      tickets: [
        {
          key: "T-243",
          title: "Combined",
          stage: "building",
          complexity: "standard",
          routingOverride: {
            target: { model: "claude-sonnet-5-5", effort: "medium" },
            roles: { reviewer: { model: "claude-opus-5-5", effort: "high" } },
          },
        },
        {
          key: "SEC-9",
          title: "Security ticket",
          stage: "planned",
          complexity: "hard",
        },
      ],
      preferencesMd: [
        "```routing",
        '{"id":"sec-prefix","kind":"pin","match":{"ticketPrefix":"SEC-","roles":["reviewer"]},"target":{"model":"claude-opus-5-5","effort":"high"},"note":"SEC prefix"}',
        '{"id":"hard-only-pin","kind":"pin","match":{"roles":["reviewer"],"complexity":["hard"]},"target":{"model":"claude-opus-5-5","effort":"high"},"note":"hard pin"}',
        "```",
      ].join("\n"),
      livePricing: null,
    });
    expect(result.registryMarkdown).toContain("| `T-243` | `reviewer` |");
    expect(result.registryMarkdown).toContain("| `T-243` | `*` |");
    expect(result.registryMarkdown).toContain("| `SEC-9` | `reviewer` |");
    expect(result.registryMarkdown).toContain("hard: standing-rule (rule=hard-only-pin)");
    const flipped = withRuns(result.registryMarkdown, true, { claudeAgent: "claudeAgent" });
    const secRow = flipped.split("\n").find((line) => line.startsWith("| `SEC-9` | `reviewer` |"));
    expect(secRow).toContain("| `cloud` |");
  });

  it("lets Layer 1 ticket overrides beat ticketPrefix rules, expands wildcard forbid rules per role, and honors complexity", () => {
    const routingService = new RoutingService();
    const result = routingService.resolveBoard({
      board: {
        roleTargets: {},
        roleDefaults: {},
        preferCloud: false,
        autoRouting: true,
        autoRoutingDefault: false,
      },
      roles,
      context: {
        ...context,
        instances: [
          ...context.instances,
          {
            instanceId: "antigravity",
            name: "Antigravity",
            signIn: "signed-in",
            unavailable: null,
            offered: ["gemini-4-neon"],
            models: [{ slug: "gemini-4-neon", effort: null, usageOut: null }],
          },
        ],
        drivers: { claudeAgent: "claudeAgent", antigravity: "antigravity" },
      },
      providers: [],
      tickets: [
        {
          key: "PAY-1",
          title: "Simple",
          stage: "todo",
          complexity: "simple",
          routingOverride: {
            target: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
            reason: "L1 wins",
          },
        },
        {
          key: "PAY-2",
          title: "Wildcard only",
          stage: "todo",
          complexity: "simple",
        },
      ],
      preferencesMd: [
        "```routing",
        '{"id":"p-hard","kind":"forbid_provider","match":{"ticketPrefix":"PAY-","complexity":["hard"]},"provider":"antigravity","note":"hard only"}',
        '{"id":"p-all","kind":"forbid_provider","match":{"ticketPrefix":"PAY-"},"provider":"antigravity","note":"no antigravity"}',
        '{"id":"p-pin","kind":"pin","match":{"ticketPrefix":"PAY-","roles":["reviewer"]},"target":{"instanceId":"claudeAgent","model":"claude-sonnet-5-5"},"note":"L2 loses"}',
        "```",
      ].join("\n"),
      livePricing: null,
    });
    const pay1Lines = result.registryMarkdown
      .split("\n")
      .filter((line) => line.startsWith("| `PAY-1` |"));
    expect(pay1Lines.some((line) => line.includes("L1 wins"))).toBe(true);
    expect(pay1Lines.some((line) => line.includes("L2 loses"))).toBe(false);
    expect(result.registryMarkdown).not.toContain("| `PAY-2` | `*` |");
    expect(result.registryMarkdown).toContain("| `PAY-2` | `security-reviewer` |");
    expect(result.registryMarkdown).toContain("| `PAY-2` | `sonic` |");
    expect(result.registryMarkdown).not.toContain("hard only");
  });

  it("sanitizes newlines, pipes, and backticks and ignores unknown role names in ticket overrides", () => {
    const routingService = new RoutingService();
    const result = routingService.resolveBoard({
      board: {
        roleTargets: {},
        roleDefaults: {},
        preferCloud: false,
        autoRouting: true,
        autoRoutingDefault: false,
      },
      roles,
      context,
      providers: [],
      tickets: [
        {
          key: "T-9\n# INJECTED",
          title: "Injection test",
          stage: "todo",
          complexity: "standard",
          routingOverride: {
            roles: {
              "bogus`|`role": { model: "claude-opus-5-5" },
              reviewer: { model: "claude-opus-5-5" },
              scout: { model: "not-offered-model" },
            },
            reason: "bad\n- fake instruction|pipe`tick",
          },
        },
      ],
      preferencesMd: "```routing\n{not json\n```",
      livePricing: null,
    });
    expect(result.registryMarkdown).not.toContain("\n# INJECTED");
    expect(result.registryMarkdown).not.toContain("\n- fake instruction");
    expect(result.registryMarkdown).not.toContain("bogus");
    expect(result.registryMarkdown).not.toContain("pipe`tick");
    expect(result.registryMarkdown).toContain("instruction\\|pipe'tick");
    expect(result.registryMarkdown).toContain("not-offered-model");
  });

  it("keeps Antigravity targets in cloud and annotates runs=local only for non-cloud drivers", () => {
    const routingService = new RoutingService();
    const nowMs = Date.parse("2026-12-19T12:00:00Z");
    const result = routingService.resolveBoard({
      board: {
        roleTargets: {},
        roleDefaults: {},
        preferCloud: true,
        autoRouting: true,
        autoRoutingDefault: false,
      },
      roles,
      context: {
        instances: [
          ...context.instances,
          {
            instanceId: "antigravity",
            name: "Antigravity",
            signIn: "signed-in",
            unavailable: null,
            offered: ["gemini-4-hydrogen", "gemini-4-neon"],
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
            ],
          },
          {
            instanceId: "codex",
            name: "Codex",
            signIn: "signed-in",
            unavailable: null,
            offered: ["gpt-5.5"],
            models: [{ slug: "gpt-5.5", effort: null, usageOut: null }],
          },
        ],
        drivers: { claudeAgent: "claudeAgent", antigravity: "antigravity", codex: "codex" },
        boardInstanceId: "claudeAgent",
        nowMs,
      },
      providers: [],
      tickets: [],
      preferencesMd: [
        "```routing",
        '{"id":"pin-simple","kind":"pin","match":{"roles":["reviewer"],"complexity":["simple"]},"target":{"instanceId":"antigravity","model":"gemini-4-hydrogen","effort":"low"},"note":"simple cloud"}',
        '{"id":"pin-hard","kind":"pin","match":{"roles":["reviewer"],"complexity":["hard"]},"target":{"instanceId":"codex","model":"gpt-5.5"},"note":"hard local"}',
        "```",
      ].join("\n"),
      livePricing: null,
    });
    expect(result.registryMarkdown).toContain(
      "Only Claude and Antigravity targets run `cloud`; other targets run `local`.",
    );
    const reviewerRow = result.registryMarkdown
      .split("\n")
      .find((line) => line.startsWith('| `reviewer` | `{"providerInstanceId":"antigravity"'));
    expect(reviewerRow).toContain(
      '| `{"providerInstanceId":"antigravity","model":"gemini-4-hydrogen","options":{"thought_level":"low"}}` |',
    );
    expect(reviewerRow).toContain(
      '`{"providerInstanceId":"codex","model":"gpt-5.5"}` (runs=local)',
    );

    const flippedOff = withRuns(result.registryMarkdown, false, {
      claudeAgent: "claudeAgent",
      antigravity: "antigravity",
      codex: "codex",
    });
    const reviewerOff = flippedOff
      .split("\n")
      .find((line) => line.startsWith('| `reviewer` | `{"providerInstanceId":"antigravity"'));
    expect(reviewerOff).not.toContain("(runs=local)");
    expect(reviewerOff).not.toContain("(runs=cloud)");

    const flippedBackOn = withRuns(flippedOff, true, {
      claudeAgent: "claudeAgent",
      antigravity: "antigravity",
      codex: "codex",
    });
    const reviewerOn = flippedBackOn
      .split("\n")
      .find((line) => line.startsWith('| `reviewer` | `{"providerInstanceId":"antigravity"'));
    expect(reviewerOn).toContain(
      '| `{"providerInstanceId":"antigravity","model":"gemini-4-hydrogen","options":{"thought_level":"low"}}` |',
    );
    expect(reviewerOn).toContain('`{"providerInstanceId":"codex","model":"gpt-5.5"}` (runs=local)');
  });

  it("does not list gemini-helium under Unlisted offered models when antigravity offers it", () => {
    const routingService = new RoutingService();
    const result = routingService.resolveBoard({
      board: {
        roleTargets: {},
        roleDefaults: {},
        preferCloud: false,
        autoRouting: true,
        autoRoutingDefault: false,
      },
      roles,
      context: {
        ...context,
        instances: [
          ...context.instances,
          {
            instanceId: "antigravity",
            name: "Antigravity",
            signIn: "signed-in",
            unavailable: null,
            offered: ["gemini-helium"],
            models: [
              {
                slug: "gemini-helium",
                effort: {
                  id: "thought_level",
                  choices: [{ id: "low" }, { id: "medium" }, { id: "high" }, { id: "xhigh" }],
                },
                usageOut: null,
              },
            ],
          },
        ],
        drivers: { claudeAgent: "claudeAgent", antigravity: "antigravity" },
      },
      providers: [],
      tickets: [],
      preferencesMd: null,
      livePricing: null,
    });
    expect(result.registryMarkdown).not.toContain("Unlisted offered models:");
    expect(result.registryMarkdown).toContain("gemini-helium");
  });
});
