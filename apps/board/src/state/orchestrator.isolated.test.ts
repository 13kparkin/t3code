import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { AtomRegistry } from "effect/reactivity";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { agentSkillsAtom } from "../chat/skills";
import { engineBridge } from "../connection/bridge";
import * as boardsModule from "./boards";
import { ensureOrchestratorInstance } from "./orchestrator";

afterEach(() => vi.restoreAllMocks());

it("lists a project's skills again only when the pstack commit changes, on a send or from a background fetch", async () => {
  const listSkills = vi.spyOn(engineBridge, "listAgentSkills").mockResolvedValue("");
  const ensurePstack = vi
    .spyOn(engineBridge, "ensurePstack")
    .mockResolvedValue({ ok: true, dir: "/pstack", commit: "one" });
  let fetched: (commit: string) => void = () => undefined;
  vi.spyOn(engineBridge, "onPstackCommit").mockImplementation((listener) => {
    fetched = listener;
    return () => undefined;
  });
  const real = boardsModule.boardEngine;
  vi.spyOn(boardsModule, "boardEngine").mockImplementation((...engine) => ({
    ...real(...engine),
    files: { read: async () => "text", list: async () => null, write: async () => undefined },
  }));
  const registry = AtomRegistry.make();
  const send = () =>
    ensureOrchestratorInstance(registry, EnvironmentId.make("e"), {
      instanceId: "codex",
      driver: "codex",
      model: "m",
      options: [],
    });

  await send();
  registry.mount(agentSkillsAtom("/p"));
  await send();
  await send();
  expect(listSkills).toHaveBeenCalledTimes(1);

  fetched("two");
  expect(listSkills).toHaveBeenCalledTimes(2);
  ensurePstack.mockResolvedValue({ ok: true, dir: "/pstack", commit: "two" });
  await send();
  expect(listSkills).toHaveBeenCalledTimes(2);
  registry.dispose();
});
