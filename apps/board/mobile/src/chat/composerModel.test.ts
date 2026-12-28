import { pickableInstances, type PickableInstance } from "@agent-board/app/providers/providers";
import { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import { userTurn } from "./chat";
import {
  MISSING_ORCHESTRATOR_INSTANCE,
  overrideModelSelection,
  resolveComposerModelChange,
  shownComposerPick,
  SWITCH_PROVIDER_BLOCKED,
} from "./composerModel";

const instances: ReadonlyArray<PickableInstance> = [
  {
    instanceId: "claudeAgent",
    driver: "claudeAgent",
    name: "Claude Code",
    signIn: "signed-in",
    account: null,
    canSignIn: false,
    unavailable: null,
    message: null,
    defaultModel: "claude-opus-5-5",
    offered: ["claude-opus-5-5", "claude-sonnet-4-5"],
    models: [
      {
        slug: "claude-opus-5-5",
        name: "Claude Opus",
        legacy: false,
        usageOut: null,
        effort: {
          id: "effort",
          defaultChoice: "medium",
          choices: [
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
      },
      {
        slug: "claude-sonnet-4-5",
        name: "Claude Sonnet",
        legacy: false,
        usageOut: null,
        effort: null,
      },
    ],
  },
  {
    instanceId: "codex",
    driver: "codex",
    name: "Codex",
    signIn: "signed-in",
    account: null,
    canSignIn: false,
    unavailable: null,
    message: null,
    defaultModel: "gpt-5",
    offered: ["gpt-5"],
    models: [{ slug: "gpt-5", name: "GPT-5", legacy: false, usageOut: null, effort: null }],
  },
];

describe("mobile composer model selection", () => {
  it("shows the thread's base instance model or the user's override", () => {
    const shown = shownComposerPick(
      instances,
      {
        instanceId: ProviderInstanceId.make("board-orchestrator-claudeAgent"),
        model: "claude-opus-5-5",
        options: [{ id: "effort", value: "high" }],
      },
      null,
    );
    expect(shown).toEqual({
      instanceId: "claudeAgent",
      model: "claude-opus-5-5",
      effort: "high",
    });

    const override = { instanceId: "claudeAgent", model: "claude-sonnet-4-5", effort: "" };
    expect(shownComposerPick(instances, null, override)).toEqual(override);
  });

  it("blocks provider switches without handoff or a prepared orchestrator instance", () => {
    expect(
      resolveComposerModelChange({
        next: { instanceId: "codex", model: "gpt-5", effort: "" },
        stayOnInstanceId: "claudeAgent",
        threadInstanceId: "board-orchestrator-claudeAgent",
        configuredInstanceIds: new Set(["board-orchestrator-codex"]),
      }),
    ).toEqual({ ok: false, error: SWITCH_PROVIDER_BLOCKED });

    expect(
      resolveComposerModelChange({
        next: { instanceId: "codex", model: "gpt-5", effort: "" },
        stayOnInstanceId: null,
        threadInstanceId: "board-orchestrator-claudeAgent",
        configuredInstanceIds: new Set(),
      }),
    ).toEqual({ ok: false, error: MISSING_ORCHESTRATOR_INSTANCE });

    expect(
      resolveComposerModelChange({
        next: { instanceId: "codex", model: "gpt-5", effort: "" },
        stayOnInstanceId: null,
        threadInstanceId: "board-orchestrator-claudeAgent",
        configuredInstanceIds: new Set(["board-orchestrator-codex"]),
      }),
    ).toEqual({
      ok: true,
      value: { instanceId: "codex", model: "gpt-5", effort: "" },
    });
  });

  it("preserves board-orchestrator-* instance IDs on same-provider and prepared cross-provider picks", () => {
    const sameProvider = overrideModelSelection(
      instances,
      { instanceId: "claudeAgent", model: "claude-opus-5-5", effort: "high" },
      "board-orchestrator-claudeAgent",
    );
    expect(sameProvider).toEqual({
      instanceId: ProviderInstanceId.make("board-orchestrator-claudeAgent"),
      model: "claude-opus-5-5",
      options: [{ id: "effort", value: "high" }],
    });

    const unprepared = overrideModelSelection(
      instances,
      { instanceId: "codex", model: "gpt-5", effort: "" },
      "board-orchestrator-claudeAgent",
      new Set(),
    );
    expect(unprepared).toBeNull();

    const prepared = overrideModelSelection(
      instances,
      { instanceId: "codex", model: "gpt-5", effort: "" },
      "board-orchestrator-claudeAgent",
      new Set(["board-orchestrator-codex"]),
    );
    expect(prepared?.instanceId).toBe("board-orchestrator-codex");

    const turn = userTurn(
      { id: ThreadId.make("t-1"), runtimeMode: "full-access", interactionMode: "default" },
      MessageId.make("m-1"),
      "hello",
      { modelSelection: sameProvider },
    );
    expect(turn.modelSelection).toEqual(sameProvider);
  });

  it("excludes internal board-agents-* and board-orchestrator-* instances from pickableInstances", () => {
    const base = {
      driver: ProviderDriverKind.make("claudeAgent"),
      enabled: true,
      installed: true,
      availability: "available" as const,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-12-19T00:00:00.000Z",
      version: null,
      models: [
        {
          slug: "claude-sonnet-5-5",
          name: "Claude Sonnet 5.5",
          isCustom: false,
          capabilities: null,
        },
      ],
      slashCommands: [],
      skills: [],
    };
    const providers: ReadonlyArray<ServerProvider> = [
      { ...base, instanceId: ProviderInstanceId.make("claudeAgent"), displayName: "Claude Code" },
      {
        ...base,
        instanceId: ProviderInstanceId.make("board-orchestrator-claudeAgent"),
        displayName: "claudeAgent (board orchestrator)",
      },
      {
        ...base,
        instanceId: ProviderInstanceId.make("board-agents-claudeAgent"),
        displayName: "claudeAgent (board agents)",
      },
    ];
    expect(pickableInstances(providers).map((instance) => instance.instanceId)).toEqual([
      "claudeAgent",
    ]);
  });
});
