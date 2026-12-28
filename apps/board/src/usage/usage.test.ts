import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import { describe, expect, it } from "vite-plus/test";

import { describeUsage, formatReset, formatWindow, orderWindows, UNAVAILABLE_DASH } from "./usage";

const NOW = Date.parse("2026-11-19T10:00:00.000Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

const window = (
  overrides: Partial<ServerProviderUsageWindow> & Pick<ServerProviderUsageWindow, "id">,
): ServerProviderUsageWindow => ({
  kind: "session",
  label: "Session",
  usedPercent: 0,
  ...overrides,
});

// SAFETY: only the fields the formatter reads are filled in; the formatter touches no others.
const provider = (overrides: Partial<ServerProvider>): ServerProvider =>
  ({
    instanceId: "claudeAgent",
    driver: "claudeAgent",
    displayName: "Claude",
    enabled: true,
    installed: true,
    auth: { status: "authenticated" },
    ...overrides,
  }) as ServerProvider;

describe("formatReset", () => {
  it.each([
    ["40 minutes out", 40 * MINUTE, "40m"],
    ["5 days 22 hours out", 5 * DAY + 22 * HOUR + 30 * MINUTE, "5d 22h"],
    ["3 hours 12 minutes out", 3 * HOUR + 12 * MINUTE, "3h 12m"],
  ])("Given a reset %s, when formatted, then it prints %s", (_label, offset, expected) => {
    expect(formatReset(at(offset), NOW)).toBe(expected);
  });
});

describe("formatWindow", () => {
  it("Given a session window at 8% resetting in 5 days 22 hours, when formatted, then it reads 8% 5d 22h", () => {
    const segment = formatWindow(
      window({ id: "five_hour", usedPercent: 8.2, resetsAt: at(5 * DAY + 22 * HOUR) }),
      NOW,
    );

    expect(segment.text).toBe("8% 5d 22h");
  });

  it("Given a Fable window at 3%, when formatted, then it reads 3% Fable", () => {
    const segment = formatWindow(
      window({ id: "seven_day_fable", kind: "weekly", label: "Weekly · Fable", usedPercent: 3 }),
      NOW,
    );

    expect(segment.text).toBe("3% Fable");
  });

  it("Given a window without a reset, when formatted, then it prints only the percent", () => {
    expect(formatWindow(window({ id: "w", usedPercent: 49.6 }), NOW).text).toBe("50%");
  });
});

describe("orderWindows", () => {
  it("Given windows in any order, when ordered, then session comes before weekly and model windows last", () => {
    const ordered = orderWindows([
      window({ id: "fable", kind: "weekly", label: "Weekly · Fable" }),
      window({ id: "week", kind: "weekly", label: "Weekly" }),
      window({ id: "session", kind: "session", label: "Session" }),
    ]);

    expect(ordered.map((entry) => entry.id)).toEqual(["session", "week", "fable"]);
  });
});

describe("describeUsage", () => {
  it("Given a Claude provider with limits, when described, then its segments read like the bar", () => {
    const [claude] = describeUsage(
      [
        provider({
          usageLimits: {
            checkedAt: at(0),
            windows: [
              window({
                id: "seven_day_fable",
                kind: "weekly",
                label: "Weekly · Fable",
                usedPercent: 3,
              }),
              window({ id: "five_hour", usedPercent: 8, resetsAt: at(5 * DAY + 22 * HOUR) }),
            ],
          },
        }),
      ],
      NOW,
    );

    expect(claude?.segments.map((segment) => segment.text)).toEqual(["8% 5d 22h", "3% Fable"]);
  });

  it("Given limits marked unavailable, when described, then the dash carries the reason", () => {
    const [claude] = describeUsage(
      [
        provider({
          usageLimits: {
            checkedAt: at(0),
            windows: [],
            unavailable: { reason: "probeFailed", message: "Claude Code is not signed in." },
          },
        }),
      ],
      NOW,
    );

    expect(claude?.segments).toEqual([
      { key: "unavailable", text: UNAVAILABLE_DASH, title: "Claude Code is not signed in." },
    ]);
  });

  it("Given limits that need Usage access, when described, then the dash says it is off and where to turn it on", () => {
    const [antigravity] = describeUsage(
      [provider({ usageLimits: { checkedAt: at(0), windows: [], needsUsageAccess: true } })],
      NOW,
    );

    expect(antigravity?.segments).toEqual([
      {
        key: "needs-usage-access",
        text: UNAVAILABLE_DASH,
        title: "Usage access is off. Turn it on in Settings -> Integrations to read usage limits.",
      },
    ]);
  });

  it("Given a signed-out provider with no limits, when described, then it shows a dash with the reason", () => {
    const [signedOut] = describeUsage(
      [provider({ auth: { status: "unauthenticated" }, message: "Run claude auth login." })],
      NOW,
    );

    expect(signedOut?.segments).toEqual([
      { key: "signed-out", text: UNAVAILABLE_DASH, title: "Run claude auth login." },
    ]);
  });

  it("Given a disabled provider, a Kiro that reports no limits and a Grok Build with limits beside Claude Code, when described, then every enabled one has a section and Kiro says it reports no limits", () => {
    const limits = { checkedAt: at(0), windows: [window({ id: "w", usedPercent: 1 })] };
    const described = describeUsage(
      [
        provider({ enabled: false, usageLimits: undefined }),
        provider({
          instanceId: ProviderInstanceId.make("kiro"),
          driver: ProviderDriverKind.make("kiro"),
          displayName: undefined,
          usageLimits: undefined,
        }),
        provider({
          instanceId: ProviderInstanceId.make("cursor"),
          driver: ProviderDriverKind.make("cursor"),
          displayName: undefined,
          usageLimits: limits,
        }),
        provider({ usageLimits: limits }),
      ],
      NOW,
    );
    expect(
      described.map((entry) => [entry.name, entry.segments.map((segment) => segment.title)]),
    ).toEqual([
      ["Kiro", ["Kiro reports no usage limits."]],
      ["Grok Build", ["Session"]],
      ["Claude", ["Session"]],
    ]);
  });

  it("Given Antigravity multi-window limits including `· Weekly` and `· 5-hour` labels, when described, then reset times are kept and timeframe labels are not mistaken for model names", () => {
    const [agy] = describeUsage(
      [
        provider({
          instanceId: ProviderInstanceId.make("antigravity"),
          driver: ProviderDriverKind.make("antigravity"),
          displayName: "Antigravity",
          usageLimits: {
            checkedAt: at(0),
            windows: [
              window({
                id: "3p-weekly",
                kind: "weekly",
                label: "Claude and GPT weekly",
                usedPercent: 30,
                resetsAt: at(3 * DAY + 4 * HOUR),
              }),
              window({
                id: "shared-weekly",
                kind: "weekly",
                label: "Claude & GPT (shared) · Weekly",
                usedPercent: 42,
                resetsAt: at(2 * DAY + 5 * HOUR),
              }),
              window({
                id: "gemini-5h",
                kind: "session",
                label: "Gemini · 5-hour",
                usedPercent: 12,
                resetsAt: at(3 * HOUR),
              }),
              window({
                id: "3p-5h",
                kind: "session",
                label: "Claude and GPT session",
                usedPercent: 15,
                resetsAt: at(2 * HOUR),
              }),
              window({
                id: "gemini-session",
                kind: "session",
                label: "Session",
                usedPercent: 10,
                resetsAt: at(1 * HOUR),
              }),
              window({
                id: "gemini-week",
                kind: "weekly",
                label: "Weekly",
                usedPercent: 25,
                resetsAt: at(4 * DAY),
              }),
            ],
          },
        }),
      ],
      NOW,
    );
    expect(agy?.segments.map((segment) => [segment.title, segment.text])).toEqual([
      ["Gemini · 5-hour", "12% 3h"],
      ["Claude and GPT session", "15% 2h"],
      ["Session", "10% 1h"],
      ["Claude and GPT weekly", "30% 3d 4h"],
      ["Claude & GPT (shared) · Weekly", "42% 2d 5h"],
      ["Weekly", "25% 4d"],
    ]);
  });

  it("Given an enabled provider that reports usageLimits while installed is false, when described, then it is still included", () => {
    const described = describeUsage(
      [
        provider({
          instanceId: ProviderInstanceId.make("antigravity"),
          driver: ProviderDriverKind.make("antigravity"),
          displayName: "Antigravity",
          installed: false,
          usageLimits: {
            checkedAt: at(0),
            windows: [
              window({
                id: "5h",
                kind: "session",
                label: "Session",
                usedPercent: 20,
                resetsAt: at(2 * HOUR),
              }),
            ],
          },
        }),
      ],
      NOW,
    );
    expect(described.map((entry) => entry.instanceId)).toEqual(["antigravity"]);
    expect(described[0]?.segments[0]?.text).toBe("20% 2h");
  });
});
