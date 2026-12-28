import { ServerProvider } from "@t3tools/contracts/server";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { windowsForModel } from "./quotaPool";

const NOW = Date.parse("2026-12-27T12:00:00.000Z");
const FUTURE = "2026-12-27T15:00:00.000Z";
const decodeProvider = Schema.decodeUnknownSync(ServerProvider);

const FIXTURES: ReadonlyArray<{
  readonly driver: string;
  readonly windowIds: ReadonlyArray<string>;
  readonly slugs: ReadonlyArray<string>;
  readonly providerIds?: Readonly<Record<string, ReadonlyArray<string>>>;
}> = [
  {
    driver: "antigravity",
    windowIds: ["gemini-5h", "gemini-weekly", "3p-5h", "3p-weekly"],
    slugs: ["gemini-4-neon", "gemini-helium", "claude-opus-5-6", "gpt-oss-120b-medium", "mystery"],
  },
  {
    driver: "claudeAgent",
    windowIds: ["five_hour", "seven_day", "seven_day_opus", "monthly_spend"],
    slugs: ["claude-opus-5-5", "claude-sonnet-5-5"],
  },
  { driver: "claudeAgent", windowIds: ["monthly_spend"], slugs: ["claude-opus-5-5"] },
  { driver: "codex", windowIds: ["primary", "secondary", "individual"], slugs: ["gpt-6-luna"] },
  { driver: "codex", windowIds: ["individual"], slugs: ["gpt-6-luna"] },
  {
    driver: "opencode",
    windowIds: ["go_weekly", "monthly", "anthropic_spend"],
    slugs: ["opencode-go/kimi-k3", "anthropic/claude-opus-5-5", "openai/gpt-6"],
    providerIds: { anthropic_spend: ["anthropic"] },
  },
];

describe("windowsForModel", () => {
  it("meters each model by exactly the windows exhaustedUsageWindow blocks it on", () => {
    for (const { driver, windowIds, slugs, providerIds } of FIXTURES) {
      for (const exhaustedId of windowIds) {
        const windows = windowIds.map((id) => ({
          id,
          kind: "session" as const,
          label: id,
          usedPercent: id === exhaustedId ? 100 : 10,
          resetsAt: FUTURE,
          ...(providerIds?.[id] === undefined ? {} : { providerIds: providerIds[id] }),
        }));
        const provider = decodeProvider({
          instanceId: driver,
          driver,
          enabled: true,
          installed: true,
          version: null,
          status: "ready",
          auth: { status: "authenticated" },
          checkedAt: "2026-12-27T11:00:00.000Z",
          models: slugs.map((slug) => ({ slug, name: slug, isCustom: false, capabilities: {} })),
          usageLimits: { checkedAt: "2026-12-27T11:00:00.000Z", windows },
        });
        for (const slug of slugs) {
          const blocked = exhaustedUsageWindow(provider, NOW, slug) !== undefined;
          const metered = windowsForModel(driver, windows, slug).some(
            (window) => window.usedPercent >= 100,
          );
          expect({ driver, exhaustedId, slug, metered }).toEqual({
            driver,
            exhaustedId,
            slug,
            metered: blocked,
          });
        }
      }
    }
  });
});
