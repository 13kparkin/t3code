import { describeUsage, UNAVAILABLE_DASH } from "@agent-board/app/usage/usage";
import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { usageRowView } from "./usageDisplay";

const NOW = Date.parse("2026-12-19T12:00:00.000Z");

// SAFETY: only fields read by describeUsage are set in this unit test fixture.
const agyProvider = (overrides: Partial<ServerProvider> = {}): ServerProvider =>
  ({
    instanceId: ProviderInstanceId.make("antigravity"),
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Antigravity",
    enabled: true,
    installed: true,
    auth: { status: "authenticated" },
    ...overrides,
  }) as ServerProvider;

describe("usageRowView", () => {
  it("stacks all Antigravity usage windows as individual full-width rows with reset times", () => {
    const [usage] = describeUsage(
      [
        agyProvider({
          usageLimits: {
            checkedAt: "2026-12-19T12:00:00.000Z",
            windows: [
              {
                id: "5h",
                kind: "session",
                label: "Session",
                usedPercent: 18,
                resetsAt: "2026-12-19T15:00:00.000Z",
              },
              {
                id: "weekly",
                kind: "weekly",
                label: "Weekly",
                usedPercent: 45,
                resetsAt: "2026-12-22T12:00:00.000Z",
              },
              {
                id: "3p-5h",
                kind: "session",
                label: "Claude and GPT session",
                usedPercent: 10,
                resetsAt: "2026-12-19T14:30:00.000Z",
              },
              {
                id: "3p-weekly",
                kind: "weekly",
                label: "Claude & GPT (shared) · Weekly",
                usedPercent: 60,
                resetsAt: "2026-12-21T16:00:00.000Z",
              },
            ],
          },
        }),
      ],
      NOW,
    );
    expect(usage).toBeDefined();
    const view = usageRowView(usage!);
    expect(view.kind).toBe("windows");
    if (view.kind === "windows") {
      expect(view.rows.map((row) => [row.title, row.text])).toEqual([
        ["Session", "18% 3h"],
        ["Claude and GPT session", "10% 2h 30m"],
        ["Weekly", "45% 3d"],
        ["Claude & GPT (shared) · Weekly", "60% 2d 4h"],
      ]);
    }
  });

  it("keeps unavailable reason in the unavailable branch", () => {
    const [usage] = describeUsage(
      [
        agyProvider({
          usageLimits: {
            checkedAt: "2026-12-19T12:00:00.000Z",
            windows: [],
            needsUsageAccess: true,
          },
        }),
      ],
      NOW,
    );
    expect(usageRowView(usage!)).toEqual({
      kind: "unavailable",
      reason: "Usage access is off. Turn it on in Settings -> Integrations to read usage limits.",
    });
    expect(usage?.segments[0]?.text).toBe(UNAVAILABLE_DASH);
  });
});
