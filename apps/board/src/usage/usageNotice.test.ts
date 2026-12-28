import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import { readingsFor, usageFacts, usageReadings } from "./usageNotice";

const NOW = Date.parse("2026-11-21T00:00:00Z");
const claude = (weekly: number, session: number) => [
  {
    id: "weekly",
    kind: "weekly" as const,
    label: "Weekly",
    usedPercent: weekly,
    resetsAt: "2026-11-26T22:00:00Z",
  },
  {
    id: "session",
    kind: "session" as const,
    label: "Session",
    usedPercent: session,
    resetsAt: "2026-11-21T03:12:00Z",
  },
];

describe("usage facts", () => {
  it("Given provider usage windows, when readings and facts are built, then each window renders with rounded percent and reset time", () => {
    const readings = usageReadings("Claude", claude(81.6, 12.2), NOW);
    expect(readings).toEqual([
      { id: "weekly", percent: 82, line: "Claude weekly 82%, resets in 5d 22h" },
      { id: "session", percent: 12, line: "Claude session 12%, resets in 3h 12m" },
    ]);
    expect(usageFacts(readings)).toBe(
      [
        "- Usage, one line for each window of your provider:",
        "  - Claude weekly 82%, resets in 5d 22h",
        "  - Claude session 12%, resets in 3h 12m",
      ].join("\n"),
    );
  });

  it("Given an unknown provider or empty windows, when readingsFor and usageFacts run, then no windows are reported", () => {
    const providers = [
      {
        instanceId: ProviderInstanceId.make("claude-1"),
        displayName: "Claude",
        driver: ProviderDriverKind.make("claudeAgent"),
        usageLimits: { checkedAt: "2026-11-21T00:00:00Z", windows: claude(50, 10) },
      },
    ];
    expect(readingsFor(providers, "missing", NOW)).toEqual([]);
    expect(readingsFor(providers, "claude-1", NOW)).toHaveLength(2);
    expect(usageFacts([])).toBe("- Your provider reports no usage windows.");
  });
});
