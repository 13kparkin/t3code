import { EnvironmentId, MessageId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ServerProvider } from "@t3tools/contracts/server";
import { AtomRegistry } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import type { OrchestratorSelection } from "../orchestrator/launch";
import { pickableInstances } from "../providers/providers";
import { prepareSend } from "./prepareSend";

const ensureInstance = async (
  _registry: AtomRegistry.AtomRegistry,
  _environmentId: EnvironmentId,
  picked: OrchestratorSelection,
) => ({ instanceId: picked.instanceId, standing: "STANDING RULES" });

const decodeProvider = Schema.decodeSync(ServerProvider);

const provider = (instanceId: string, driver: string, slug: string) =>
  decodeProvider({
    instanceId,
    driver,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    setup: { canAuthenticate: false, canInstall: false },
    checkedAt: "2026-11-30T10:00:00.000Z",
    models: [{ slug, name: slug, isCustom: false, isDefault: true, capabilities: null }],
  });

const instances = pickableInstances([
  provider("claudeAgent", "claudeAgent", "claude-opus-5-5"),
  provider("codex", "codex", "gpt-6-luna"),
]);

const thread = {
  modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-5-5" },
  runtimeMode: "full-access" as const,
};

describe("prepareSend for a free agent", () => {
  it.each([
    {
      name: "a pick onto another provider goes out plain, with no rules and full access kept",
      overridden: true,
      expected: {
        selection: { instanceId: "codex", model: "gpt-6-luna" },
        standing: null,
        runtimeMode: null,
        attachments: [],
      },
    },
    {
      name: "a send without a pick keeps the thread's model",
      overridden: false,
      expected: { selection: null, standing: null, runtimeMode: null, attachments: [] },
    },
  ])("$name", async ({ overridden, expected }) => {
    const prepared = await prepareSend(
      AtomRegistry.make(),
      EnvironmentId.make("local"),
      {
        threadId: "thread-1",
        messageId: MessageId.make("message-1"),
        text: "hello",
        files: [],
        fresh: false,
        shown: { instanceId: "codex", model: "gpt-6-luna", effort: "" },
        overridden,
        state: { kind: "sending" },
      },
      instances,
      thread,
      true,
      "agent",
      ensureInstance,
    );
    expect(prepared).toEqual(expected);
  });
});

const moved = {
  selection: { instanceId: "codex", model: "gpt-6-luna" },
  standing: "STANDING RULES",
  attachments: [],
};

describe("prepareSend moving an orchestrator to another provider", () => {
  it.each([
    {
      name: "a full-access chat switches during a running turn and its mode stays",
      runtimeMode: "full-access",
      busy: true,
      expected: { ...moved, runtimeMode: null },
    },
    {
      name: "an approval-required chat refuses the switch during a running turn",
      runtimeMode: "approval-required",
      busy: true,
      expected: { error: "Stop the turn before switching provider." },
    },
    {
      name: "an idle approval-required chat moves to full access",
      runtimeMode: "approval-required",
      busy: false,
      expected: { ...moved, runtimeMode: "full-access" },
    },
  ] as const)("$name", async ({ runtimeMode, busy, expected }) => {
    const prepared = await prepareSend(
      AtomRegistry.make(),
      EnvironmentId.make("local"),
      {
        threadId: "thread-1",
        messageId: MessageId.make("message-1"),
        text: "hello",
        files: [],
        fresh: false,
        shown: { instanceId: "codex", model: "gpt-6-luna", effort: "" },
        overridden: true,
        state: { kind: "sending" },
      },
      instances,
      { ...thread, runtimeMode },
      busy,
      "orchestrator",
      ensureInstance,
    );
    expect(prepared).toEqual(expected);
  });
});
