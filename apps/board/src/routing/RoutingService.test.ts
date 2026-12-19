import { describe, expect, it } from "vite-plus/test";

import { withRuns } from "../domain/roleRegistry";
import {
  parseRegistryDescriptions,
  registryText,
  resolveRoles,
  rolesWithDescriptions,
} from "../orchestrator/boardRoles";
import { RoutingComposition } from "./index";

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

describe("RoutingService", () => {
  it("produces byte-identical legacy registry when autoRouting is OFF even with ticket and standing overrides", () => {
    const composition = new RoutingComposition();
    const board = {
      roleTargets: { reviewer: { model: "claude-opus-5-5", effort: "high" } },
      roleDefaults: {},
      preferCloud: false,
      autoRouting: false,
      autoRoutingDefault: false,
    };
    const result = composition.service.resolveBoard({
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
    const composition = new RoutingComposition();
    const result = composition.service.resolveBoard({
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
    const composition = new RoutingComposition();
    const result = composition.service.resolveBoard({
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
});
