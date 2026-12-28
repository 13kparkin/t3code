import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ServerProvider } from "@t3tools/contracts/server";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { limitHits, withLimitHits } from "./limitHits";

const MINUTE = 60_000;
const NOW = Date.parse("2026-12-27T12:00:00.000Z");
const at = (minutes: number) => new Date(NOW + minutes * MINUTE).toISOString();
const decodeProvider = Schema.decodeUnknownSync(ServerProvider);

const provider = (
  instanceId: string,
  slugs: ReadonlyArray<string>,
  read?: { readonly checkedMinutes: number; readonly used: Readonly<Record<string, number>> },
) =>
  decodeProvider({
    instanceId,
    driver: instanceId,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: at(-1),
    models: slugs.map((slug) => ({ slug, name: slug, isCustom: false, capabilities: {} })),
    ...(read === undefined
      ? {}
      : {
          usageLimits: {
            checkedAt: at(read.checkedMinutes),
            windows: Object.entries(read.used).map(([id, usedPercent]) => ({
              id,
              kind: "session",
              label: id,
              usedPercent,
              resetsAt: at(120),
            })),
          },
        }),
  });

type Thread = Parameters<typeof limitHits>[1][number];

const run = (
  instanceId: string,
  model: string,
  minutes: number,
  outcome: "limit" | "ok" | "error",
  extra: Partial<Thread> = {},
): Thread => ({
  modelSelection: { instanceId: ProviderInstanceId.make(instanceId), model },
  status: outcome === "ok" ? "completed" : "failed",
  lastErrorClass:
    outcome === "limit" ? "usage_limit" : outcome === "error" ? "provider_error" : null,
  usageLimitResetAt: null,
  latestRunRequestedAt: null,
  latestRunCompletedAt: DateTime.makeUnsafe(NOW + minutes * MINUTE),
  updatedAt: DateTime.makeUnsafe(NOW + minutes * MINUTE),
  archivedAt: null,
  ...extra,
});

const AGY = ["gemini-4-neon", "gemini-helium", "claude-opus-5-6"];
const CLAUDE = ["claude-opus-5-5", "claude-sonnet-5-5"];

const held = (
  providers: ReadonlyArray<ServerProvider>,
  threads: ReadonlyArray<Thread>,
): ReadonlyArray<string> =>
  limitHits(providers, threads, NOW)
    .map((hit) => `${hit.instanceId}/${hit.model} until ${(hit.untilMs - NOW) / MINUTE}m`)
    .toSorted();

describe("limitHits", () => {
  it.each([
    {
      name: "holds only the Claude and GPT pool of an agents copy until the reported reset",
      providers: [provider("antigravity", AGY)],
      threads: [
        run("board-agents-antigravity", "claude-opus-5-6", -2, "limit", {
          usageLimitResetAt: at(120),
        }),
      ],
      expected: ["antigravity/claude-opus-5-6 until 120m"],
    },
    {
      name: "holds only the Gemini pool when a Gemini run hits its limit",
      providers: [provider("antigravity", AGY)],
      threads: [run("antigravity", "gemini-helium", -2, "limit")],
      expected: ["antigravity/gemini-4-neon until 3m", "antigravity/gemini-helium until 3m"],
    },
    {
      name: "falls back to the minimum hold when the reported reset is not after the failure",
      providers: [provider("antigravity", AGY)],
      threads: [run("antigravity", "claude-opus-5-6", -2, "limit", { usageLimitResetAt: at(-10) })],
      expected: ["antigravity/claude-opus-5-6 until 3m"],
    },
    {
      name: "ignores a reported reset more than 8 days after the failure",
      providers: [provider("antigravity", AGY)],
      threads: [
        run("antigravity", "claude-opus-5-6", -2, "limit", {
          usageLimitResetAt: at(9 * 24 * 60),
        }),
      ],
      expected: ["antigravity/claude-opus-5-6 until 3m"],
    },
    {
      name: "grows the minimum hold by 5 minutes per failure since the last success",
      providers: [provider("antigravity", AGY)],
      threads: [
        run("antigravity", "claude-opus-5-6", -20, "ok"),
        run("antigravity", "claude-opus-5-6", -9, "limit"),
        run("antigravity", "claude-opus-5-6", -6, "limit"),
        run("antigravity", "claude-opus-5-6", -3, "limit"),
      ],
      expected: ["antigravity/claude-opus-5-6 until 12m"],
    },
    {
      name: "caps the minimum hold at 30 minutes",
      providers: [provider("antigravity", AGY)],
      threads: Array.from({ length: 8 }, (_, index) =>
        run("antigravity", "claude-opus-5-6", -8 + index, "limit"),
      ),
      expected: ["antigravity/claude-opus-5-6 until 29m"],
    },
    {
      name: "ends the hold on a later success on the same pool",
      providers: [provider("antigravity", AGY)],
      threads: [
        run("antigravity", "claude-opus-5-6", -10, "limit", { usageLimitResetAt: at(120) }),
        run("board-agents-antigravity", "claude-opus-5-6", -5, "ok"),
      ],
      expected: [],
    },
    {
      name: "keeps the hold after a later success on the other pool",
      providers: [provider("antigravity", AGY)],
      threads: [
        run("antigravity", "claude-opus-5-6", -10, "limit", { usageLimitResetAt: at(120) }),
        run("antigravity", "gemini-4-neon", -5, "ok"),
      ],
      expected: ["antigravity/claude-opus-5-6 until 120m"],
    },
    {
      name: "ends the hold on a healthy usage read taken after the minimum hold",
      providers: [provider("antigravity", AGY, { checkedMinutes: -2, used: { "3p-5h": 20 } })],
      threads: [
        run("antigravity", "claude-opus-5-6", -10, "limit", { usageLimitResetAt: at(120) }),
      ],
      expected: [],
    },
    {
      name: "keeps the hold when the healthy read predates the minimum hold",
      providers: [provider("antigravity", AGY, { checkedMinutes: -8, used: { "3p-5h": 20 } })],
      threads: [
        run("antigravity", "claude-opus-5-6", -10, "limit", { usageLimitResetAt: at(120) }),
      ],
      expected: ["antigravity/claude-opus-5-6 until 120m"],
    },
    {
      name: "holds every model on a Claude Code account after an orchestrator hits its limit",
      providers: [provider("claudeAgent", CLAUDE)],
      threads: [
        run("board-orchestrator-claudeAgent", "claude-opus-5-5", -2, "limit", {
          usageLimitResetAt: at(60),
        }),
      ],
      expected: [
        "claudeAgent/claude-opus-5-5 until 60m",
        "claudeAgent/claude-sonnet-5-5 until 60m",
      ],
    },
    {
      name: "releases the models a later Claude read shows healthy and keeps a used-up scoped one",
      providers: [
        provider("claudeAgent", CLAUDE, {
          checkedMinutes: -1,
          used: { five_hour: 40, seven_day: 50, seven_day_opus: 100 },
        }),
      ],
      threads: [
        run("board-agents-claudeAgent", "claude-opus-5-5", -10, "limit", {
          usageLimitResetAt: at(600),
        }),
      ],
      expected: ["claudeAgent/claude-opus-5-5 until 600m"],
    },
    {
      name: "keeps a weekly reset reported more than a day ago",
      providers: [provider("antigravity", AGY)],
      threads: [
        run("antigravity", "claude-opus-5-6", -2 * 24 * 60, "limit", {
          usageLimitResetAt: at(3 * 24 * 60),
        }),
      ],
      expected: [`antigravity/claude-opus-5-6 until ${3 * 24 * 60}m`],
    },
    {
      name: "ignores archived threads, holds that have ended, and other failure classes",
      providers: [provider("antigravity", AGY)],
      threads: [
        run("antigravity", "claude-opus-5-6", -2, "limit", {
          archivedAt: DateTime.makeUnsafe(NOW),
        }),
        run("antigravity", "claude-opus-5-6", -25 * 60, "limit"),
        run("antigravity", "gemini-helium", -2, "error"),
      ],
      expected: [],
    },
    {
      name: "keeps the hold after cancelled, interrupted, or rolled back runs",
      providers: [provider("antigravity", AGY)],
      threads: [
        run("antigravity", "claude-opus-5-6", -10, "limit", { usageLimitResetAt: at(120) }),
        run("antigravity", "claude-opus-5-6", -5, "ok", { status: "cancelled" }),
        run("antigravity", "claude-opus-5-6", -4, "ok", { status: "interrupted" }),
        run("antigravity", "claude-opus-5-6", -3, "ok", { status: "rolled_back" }),
      ],
      expected: ["antigravity/claude-opus-5-6 until 120m"],
    },
    {
      name: "keeps a 5-day weekly hold older than 24h when the healthy read is 10s after failure",
      providers: [
        provider("antigravity", AGY, {
          checkedMinutes: -25 * 60 + 10 / 60,
          used: { "3p-5h": 20 },
        }),
      ],
      threads: [
        run("antigravity", "claude-opus-5-6", -25 * 60, "limit", {
          usageLimitResetAt: at(4 * 24 * 60),
        }),
      ],
      expected: [`antigravity/claude-opus-5-6 until ${4 * 24 * 60}m`],
    },
    {
      name: "merges overlapping account and 3p holds keeping the later reset (account first)",
      providers: [provider("antigravity", [...AGY, "unknown-model"])],
      threads: [
        run("antigravity", "unknown-model", -2, "limit"),
        run("antigravity", "claude-opus-5-6", -2, "limit", { usageLimitResetAt: at(120) }),
      ],
      expected: [
        "antigravity/claude-opus-5-6 until 120m",
        "antigravity/gemini-4-neon until 3m",
        "antigravity/gemini-helium until 3m",
        "antigravity/unknown-model until 120m",
      ],
    },
    {
      name: "merges overlapping account and 3p holds keeping the later reset (3p first)",
      providers: [provider("antigravity", [...AGY, "unknown-model"])],
      threads: [
        run("antigravity", "claude-opus-5-6", -2, "limit", { usageLimitResetAt: at(120) }),
        run("antigravity", "unknown-model", -2, "limit"),
      ],
      expected: [
        "antigravity/claude-opus-5-6 until 120m",
        "antigravity/gemini-4-neon until 3m",
        "antigravity/gemini-helium until 3m",
        "antigravity/unknown-model until 120m",
      ],
    },
  ])("$name", ({ providers, threads, expected }) => {
    expect(held(providers, threads)).toEqual(expected);
  });
});

describe("withLimitHits", () => {
  it("marks a held model as out of usage until the hold ends and keeps a window's own reset", () => {
    const instances = [
      {
        instanceId: "antigravity",
        models: [
          { slug: "claude-opus-5-6", usageOut: null },
          { slug: "claude-sonnet-5-5", usageOut: { resetsAt: at(30) } },
          { slug: "gemini-4-neon", usageOut: null },
        ],
      },
    ];
    const hits = ["claude-opus-5-6", "claude-sonnet-5-5"].map((model) => ({
      instanceId: "antigravity",
      model,
      untilMs: NOW + 90 * MINUTE,
    }));
    expect(withLimitHits(instances, hits)[0]?.models).toEqual([
      { slug: "claude-opus-5-6", usageOut: { resetsAt: at(90) } },
      { slug: "claude-sonnet-5-5", usageOut: { resetsAt: at(30) } },
      { slug: "gemini-4-neon", usageOut: null },
    ]);
  });
});
