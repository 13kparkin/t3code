import type { PickableInstance } from "@agent-board/app/providers/providers";
import { MessageId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { userTurn } from "./chat";
import {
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

  it("blocks provider switches when the thread does not allow handoff", () => {
    expect(
      resolveComposerModelChange({
        next: { instanceId: "codex", model: "gpt-5", effort: "" },
        stayOnInstanceId: "claudeAgent",
      }),
    ).toEqual({ ok: false, error: SWITCH_PROVIDER_BLOCKED });
    expect(
      resolveComposerModelChange({
        next: { instanceId: "claudeAgent", model: "claude-sonnet-4-5", effort: "" },
        stayOnInstanceId: "claudeAgent",
      }),
    ).toEqual({
      ok: true,
      value: { instanceId: "claudeAgent", model: "claude-sonnet-4-5", effort: "" },
    });
  });

  it("includes an overridden modelSelection in userTurn", () => {
    const selection = overrideModelSelection(instances, {
      instanceId: "claudeAgent",
      model: "claude-opus-5-5",
      effort: "high",
    });
    expect(selection).toEqual({
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-opus-5-5",
      options: [{ id: "effort", value: "high" }],
    });
    const turn = userTurn(
      { id: ThreadId.make("t-1"), runtimeMode: "full-access", interactionMode: "default" },
      MessageId.make("m-1"),
      "hello",
      { modelSelection: selection },
    );
    expect(turn.modelSelection).toEqual(selection);
  });
});
