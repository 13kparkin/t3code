import { describeUsage, UNAVAILABLE_DASH } from "@agent-board/app/usage/usage";
import { ServerProvider } from "@t3tools/contracts/server";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { usageRowView } from "./usageDisplay";

const NOW = Date.parse("2026-12-19T12:00:00.000Z");
const decodeProvider = Schema.decodeUnknownSync(ServerProvider);

const agyProvider = (usageLimits: ServerProvider["usageLimits"]): ServerProvider =>
  decodeProvider({
    instanceId: "antigravity",
    driver: "antigravity",
    displayName: "Antigravity",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    setup: { canAuthenticate: false, canInstall: false },
    checkedAt: "2026-12-19T12:00:00.000Z",
    models: [],
    usageLimits,
  });

describe("usageRowView", () => {
  it("stacks all Antigravity usage windows as individual full-width rows with reset times", () => {
    const [usage] = describeUsage(
      [
        agyProvider({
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
        }),
      ],
      NOW,
    );
    if (usage === undefined) throw new Error("expected Antigravity usage entry");
    const view = usageRowView(usage);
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
          checkedAt: "2026-12-19T12:00:00.000Z",
          windows: [],
          needsUsageAccess: true,
        }),
      ],
      NOW,
    );
    if (usage === undefined) throw new Error("expected Antigravity usage entry");
    expect(usageRowView(usage)).toEqual({
      kind: "unavailable",
      reason: "Usage access is off. Turn it on in Settings -> Integrations to read usage limits.",
    });
    expect(usage.segments[0]?.text).toBe(UNAVAILABLE_DASH);
  });

  it("keeps valid windows when segments mix a window with a dash", () => {
    const view = usageRowView({
      instanceId: "antigravity",
      driver: "antigravity",
      name: "Antigravity",
      segments: [
        { key: "5h", title: "Session", text: "18% 3h" },
        { key: "other", title: "Extra quota unavailable", text: UNAVAILABLE_DASH },
      ],
    });
    expect(view).toEqual({
      kind: "windows",
      rows: [
        { key: "5h", title: "Session", text: "18% 3h" },
        { key: "other", title: "Extra quota unavailable", text: UNAVAILABLE_DASH },
      ],
    });
  });
});
