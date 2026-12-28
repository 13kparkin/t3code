import { ServerProvider } from "@t3tools/contracts/server";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { routingWatch } from "./index";

const MINUTE = 60_000;
const NOW = Date.parse("2026-12-27T12:00:00.000Z");
const at = (minutes: number) => new Date(NOW + minutes * MINUTE).toISOString();
const decodeProvider = Schema.decodeUnknownSync(ServerProvider);

const antigravity = (
  windows: ReadonlyArray<{ readonly usedPercent: number; readonly resetMinutes: number }>,
  checkedMinutes = -30,
  enabled = true,
) =>
  decodeProvider({
    instanceId: "antigravity",
    driver: "antigravity",
    enabled,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: at(checkedMinutes),
    models: ["claude-opus-5-6", "gemini-4-neon"].map((slug) => ({
      slug,
      name: slug,
      isCustom: false,
      capabilities: {},
    })),
    usageLimits: {
      checkedAt: at(checkedMinutes),
      windows: windows.map(({ usedPercent, resetMinutes }, index) => ({
        id: index === 0 ? "3p-5h" : "gemini-5h",
        kind: "session",
        label: "Session",
        usedPercent,
        resetsAt: at(resetMinutes),
        windowDurationMins: 300,
      })),
    },
  });

const wake = (provider: ServerProvider, threads: Parameters<typeof routingWatch>[1] = []) => {
  const { wakeAtMs, staleReset } = routingWatch([provider], threads, NOW);
  return { wakeMinutes: wakeAtMs === null ? null : (wakeAtMs - NOW) / MINUTE, staleReset };
};

describe("routingWatch", () => {
  it.each([
    {
      name: "wakes at a used-up window's reset and asks for a read then",
      provider: antigravity([{ usedPercent: 100, resetMinutes: 120 }]),
      expected: { wakeMinutes: 120, staleReset: true },
    },
    {
      name: "doubles the gap after a reset the engine has not read since",
      provider: antigravity([{ usedPercent: 100, resetMinutes: -7 }]),
      expected: { wakeMinutes: 8, staleReset: true },
    },
    {
      name: "keeps doubling up to 315 minutes after the reset",
      provider: antigravity([{ usedPercent: 100, resetMinutes: -200 }], -300),
      expected: { wakeMinutes: 115, staleReset: true },
    },
    {
      name: "stops asking 6 hours after the reset",
      provider: antigravity([{ usedPercent: 100, resetMinutes: -320 }], -400),
      expected: { wakeMinutes: null, staleReset: false },
    },
    {
      name: "does not wake once the engine has read usage after the reset",
      provider: antigravity([{ usedPercent: 100, resetMinutes: -7 }], -2),
      expected: { wakeMinutes: null, staleReset: false },
    },
    {
      name: "does not wake for a window below the hard limit",
      provider: antigravity([{ usedPercent: 60, resetMinutes: 120 }]),
      expected: { wakeMinutes: null, staleReset: false },
    },
    {
      name: "ignores a turned-off provider",
      provider: antigravity([{ usedPercent: 100, resetMinutes: 120 }], -30, false),
      expected: { wakeMinutes: null, staleReset: false },
    },
  ])("$name", ({ provider, expected }) => {
    expect(wake(provider)).toEqual(expected);
  });

  it("wakes at the earlier hold end without asking for a read, and names the held model", () => {
    const failedAt = DateTime.makeUnsafe(NOW - 2 * MINUTE);
    const provider = antigravity([
      { usedPercent: 20, resetMinutes: 120 },
      { usedPercent: 100, resetMinutes: 240 },
    ]);
    const threads = [
      {
        modelSelection: { instanceId: provider.instanceId, model: "claude-opus-5-6" },
        status: "failed" as const,
        lastErrorClass: "usage_limit" as const,
        usageLimitResetAt: null,
        latestRunRequestedAt: null,
        latestRunCompletedAt: null,
        updatedAt: failedAt,
        archivedAt: null,
      },
    ];
    expect(wake(provider, threads)).toEqual({ wakeMinutes: 3, staleReset: false });
    expect(routingWatch([provider], threads, NOW).fingerprint).toContain(
      "held=antigravity/claude-opus-5-6",
    );
  });

  it("keeps the same fingerprint between deadlines", () => {
    const provider = antigravity([{ usedPercent: 100, resetMinutes: 120 }]);
    expect(routingWatch([provider], [], NOW).fingerprint).toBe(
      routingWatch([provider], [], NOW + 60 * MINUTE).fingerprint,
    );
    expect(routingWatch([provider], [], NOW).fingerprint).not.toBe(
      routingWatch([provider], [], NOW + 121 * MINUTE).fingerprint,
    );
  });

  it("does not wake for non-gating Codex individual or Claude monthly_spend windows", () => {
    const codex = decodeProvider({
      instanceId: "codex",
      driver: "codex",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: at(-30),
      models: [{ slug: "gpt-6-luna", name: "gpt-6-luna", isCustom: false, capabilities: {} }],
      usageLimits: {
        checkedAt: at(-30),
        windows: [
          { id: "primary", kind: "session", label: "Session", usedPercent: 20, resetsAt: at(120) },
          {
            id: "individual",
            kind: "session",
            label: "Individual",
            usedPercent: 100,
            resetsAt: at(30),
          },
        ],
      },
    });
    const claude = decodeProvider({
      instanceId: "claudeAgent",
      driver: "claudeAgent",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: at(-30),
      models: [
        { slug: "claude-opus-5-5", name: "claude-opus-5-5", isCustom: false, capabilities: {} },
      ],
      usageLimits: {
        checkedAt: at(-30),
        windows: [
          {
            id: "five_hour",
            kind: "session",
            label: "5h",
            usedPercent: 20,
            resetsAt: at(120),
          },
          {
            id: "monthly_spend",
            kind: "monthly",
            label: "Monthly spend",
            usedPercent: 100,
            resetsAt: at(30),
          },
        ],
      },
    });
    expect(wake(codex)).toEqual({ wakeMinutes: null, staleReset: false });
    expect(wake(claude)).toEqual({ wakeMinutes: null, staleReset: false });
  });

  it("keeps step 0 active during the wake jitter window", () => {
    const provider = antigravity([{ usedPercent: 100, resetMinutes: 0 }], -30);
    const inJitter = routingWatch([provider], [], NOW + 10_000, 20_000);
    expect(inJitter.wakeAtMs).toBe(NOW);
    expect(inJitter.staleReset).toBe(true);
    const pastJitter = routingWatch([provider], [], NOW + 20_000, 20_000);
    expect(pastJitter.wakeAtMs).toBe(NOW + 5 * MINUTE);
    expect(pastJitter.staleReset).toBe(true);
  });
});
