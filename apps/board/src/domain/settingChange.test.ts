import { describe, expect, it } from "vite-plus/test";

import { mergeForYou, openCards } from "./forYou";
import {
  canApplyAutoChange,
  describeSettingChange,
  MAX_AUTO_CHANGES_PER_MINUTE,
  parseRawSettingWrite,
  SETTING_TRUST_TIER,
  settingTrustTier,
  validateSettingChange,
} from "./settingChange";

const ctx = {
  roleProblem: (role: string) => (role === "reviewer" ? null : `unknown role ${role}`),
  knownReviewTemplates: ["Review loop", "Strict"],
  knownTicketSkills: ["create-ticket"],
  instanceExists: (id: string) => id === "claudeAgent",
};

describe("settingChange trust tiers (AC8 & q-T-243-design)", () => {
  it("keeps ONLY board.roleTarget and board.autoRouting in Tier 1 auto-apply", () => {
    const autoKeys = Object.entries(SETTING_TRUST_TIER)
      .filter(([, tier]) => tier === "auto")
      .map(([key]) => key)
      .toSorted();
    expect(autoKeys).toEqual(["board.autoRouting", "board.roleTarget"]);
    expect(SETTING_TRUST_TIER["board.builderCap"]).toBe("approve");
    expect(SETTING_TRUST_TIER["board.reviewTemplate"]).toBe("approve");
    expect(SETTING_TRUST_TIER["board.preferCloud"]).toBe("approve");
    expect(SETTING_TRUST_TIER["board.cloudBuilderCap"]).toBe("approve");
    expect(SETTING_TRUST_TIER["board.antigravityProject"]).toBe("approve");
    expect(SETTING_TRUST_TIER["app.ticketSkill"]).toBe("approve");
  });

  it("validates and describes board.antigravityProject set and clear at Tier 2", () => {
    const setWrite = parseRawSettingWrite({
      scope: "board",
      key: "antigravityProject",
      value: "My Project",
    });
    expect(settingTrustTier(setWrite)).toBe("approve");
    expect(describeSettingChange(setWrite)).toBe("board.antigravityProject -> My Project");
    const clearWrite = parseRawSettingWrite({
      scope: "board",
      key: "antigravityProject",
      value: null,
    });
    expect(settingTrustTier(clearWrite)).toBe("approve");
    expect(describeSettingChange(clearWrite)).toBe(
      "board.antigravityProject -> default (<owner>/<repo>)",
    );
    const badWrite = parseRawSettingWrite({
      scope: "board",
      key: "antigravityProject",
      value: "a..b",
    });
    expect(settingTrustTier(badWrite)).toBe("forbidden");
  });

  it("rejects forbidden and unknown keys via fallback envelope without causing foryou.jsonl parse errors", () => {
    const forbidden = [
      { scope: "app", key: "engineTokens", value: "leak" },
      { scope: "app", key: "phonePushKey", value: "/tmp/key.json" },
      { scope: "app", key: "engineUrl", value: "http://evil" },
      { scope: "app", key: "networkAccess", value: true },
      { scope: "app", key: "worktreeCleanup", value: true },
      { scope: "board", key: "unknownKey", value: 123 },
    ];
    for (const raw of forbidden) {
      const parsed = parseRawSettingWrite(raw);
      expect(settingTrustTier(parsed)).toBe("forbidden");
      const validated = validateSettingChange(parsed, ctx);
      expect(validated.ok).toBe(false);
      if (!validated.ok) expect(validated.tier).toBe("forbidden");
    }

    const jsonl = JSON.stringify({
      id: "sc-bad",
      kind: "setting_change",
      title: "Bad setting",
      body: "",
      status: "open",
      createdAt: "2026-12-19T12:00:00Z",
      write: { scope: "app", key: "networkAccess", value: true },
    });
    const merged = mergeForYou(jsonl, []);
    expect(merged.problems).toEqual([]);
    expect(merged.cards).toHaveLength(1);
    expect(openCards(merged.cards)).toEqual([]);
  });

  it("blocks board-managed instance spoofing on roleTarget and defaultOrchestrator", () => {
    const spoofed = parseRawSettingWrite({
      scope: "board",
      key: "roleTarget",
      value: { role: "reviewer", instanceId: "board-agents-claudeAgent", model: "claude-opus-5-5" },
    });
    const res = validateSettingChange(spoofed, ctx);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.tier).toBe("forbidden");

    const spoofedOrch = parseRawSettingWrite({
      scope: "app",
      key: "defaultOrchestrator",
      value: {
        instanceId: "board-orchestrator-claudeAgent",
        model: "claude-opus-5-5",
        effort: "medium",
      },
    });
    const resOrch = validateSettingChange(spoofedOrch, ctx);
    expect(resOrch.ok).toBe(false);
    if (!resOrch.ok) expect(resOrch.tier).toBe("forbidden");
  });

  it("enforces the sliding-window Tier 1 rate limit (<= 5 per 60s)", () => {
    const base = 1_000_000;
    const five = Array.from({ length: MAX_AUTO_CHANGES_PER_MINUTE }, (_, i) => base + i * 1_000);
    expect(canApplyAutoChange(five, base + 30_000)).toBe(false);
    expect(canApplyAutoChange(five, base + 61_000)).toBe(true);
  });

  it("keeps Tier 2 approve cards in openCards while hiding Tier 1 auto cards", () => {
    const tier1 = JSON.stringify({
      id: "sc-1",
      kind: "setting_change",
      title: "Auto routing on",
      body: "",
      status: "open",
      createdAt: "2026-12-19T12:00:00Z",
      write: { scope: "board", key: "autoRouting", value: true },
    });
    const tier2 = JSON.stringify({
      id: "sc-2",
      kind: "setting_change",
      title: "Raise builder cap",
      body: "More parallel work",
      status: "open",
      createdAt: "2026-12-19T12:01:00Z",
      write: { scope: "board", key: "builderCap", value: 4 },
    });
    const merged = mergeForYou(`${tier1}\n${tier2}`, []);
    expect(merged.problems).toEqual([]);
    expect(openCards(merged.cards).map((c) => c.id)).toEqual(["sc-2"]);
  });

  it("validates defaultOrchestrator with orchestratorProblem when supplied", () => {
    const strictCtx = {
      ...ctx,
      orchestratorProblem: (target: { instanceId: string; model: string; effort: string }) => {
        if (target.model !== "claude-opus-5-5") return `unoffered model ${target.model}`;
        if (target.effort !== "medium") return `invalid effort ${target.effort}`;
        return null;
      },
    };
    const badModel = parseRawSettingWrite({
      scope: "app",
      key: "defaultOrchestrator",
      value: { instanceId: "claudeAgent", model: "missing-model", effort: "medium" },
    });
    expect(validateSettingChange(badModel, strictCtx)).toEqual({
      ok: false,
      tier: "approve",
      reason: "unoffered model missing-model",
    });

    const badEffort = parseRawSettingWrite({
      scope: "app",
      key: "defaultOrchestrator",
      value: { instanceId: "claudeAgent", model: "claude-opus-5-5", effort: "turbo" },
    });
    expect(validateSettingChange(badEffort, strictCtx)).toEqual({
      ok: false,
      tier: "approve",
      reason: "invalid effort turbo",
    });
  });

  it("ignores inherited prototype keys when resolving roleRequests and settingRequests", () => {
    const jsonl = [
      JSON.stringify({
        id: "toString",
        kind: "setting_change",
        title: "Raise cap",
        body: "",
        status: "open",
        createdAt: "2026-12-19T12:00:00Z",
        write: { scope: "board", key: "builderCap", value: 3 },
      }),
      JSON.stringify({
        id: "constructor",
        kind: "role_target",
        title: "Switch role",
        body: "",
        status: "open",
        createdAt: "2026-12-19T12:01:00Z",
        write: { role: "reviewer", model: "claude-opus-5-5" },
      }),
    ].join("\n");
    const merged = mergeForYou(jsonl, [], {}, {});
    expect(
      merged.cards.every((card) => card.origin === "file" && card.item.status === "open"),
    ).toBe(true);
  });
});
