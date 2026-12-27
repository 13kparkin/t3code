import type { EngineSkillPort } from "@agent-board/app/chat/engineSkills";
import { EnvironmentId, ProviderDriverKind, type ServerProvider } from "@t3tools/contracts";
import { Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { combineMobileAgentSkills, createMobileAgentSkillsStore } from "./agentSkillsStore";

type Status =
  | { readonly kind: "connected"; readonly environmentId: EnvironmentId }
  | { readonly kind: "offline" };

const ENV = EnvironmentId.make("env-1");

const claudeFallbackProviders: ReadonlyArray<Pick<ServerProvider, "driver" | "skills">> = [
  {
    driver: ProviderDriverKind.make("claudeAgent"),
    skills: [
      {
        name: "pstack-t3:reframe",
        path: "/home/.agent-board/pstack-t3/skills/reframe/SKILL.md",
        description: "Fallback skill",
        enabled: true,
        userInvocationOnly: true,
      },
    ],
  },
];

const flushAsync = async () => {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
};

function makeFixture(port: EngineSkillPort) {
  const statusAtom = Atom.make<Status>({ kind: "connected", environmentId: ENV });
  const projectsAtom = Atom.make([{ environmentId: ENV, workspaceRoot: "/repo" }]);
  const settingsAtom = Atom.make<null>(null);
  const store = createMobileAgentSkillsStore({
    statusAtom,
    projectsAtom,
    settingsAtom,
    skillPort: () => port,
  });
  const registry = AtomRegistry.make();
  return { statusAtom, store, registry };
}

describe("mobile agentSkills", () => {
  it("runs zero RPCs before trigger and returns the Claude fallback immediately", () => {
    const browseCalls: string[] = [];
    const { store, registry } = makeFixture({
      browse: async (root) => {
        browseCalls.push(root);
        return [];
      },
      readFile: async () => null,
    });
    const unmountHost = registry.mount(store.hostSkillsAtom(ENV));
    const unmountProject = registry.mount(store.projectSkillsAtom(`${ENV}\0/repo`));

    expect(browseCalls).toEqual([]);
    expect(registry.get(store.hostSkillsAtom(ENV))).toBeNull();
    expect(registry.get(store.projectSkillsAtom(`${ENV}\0/repo`))).toBeNull();
    const combined = combineMobileAgentSkills(
      registry.get(store.projectSkillsAtom(`${ENV}\0/repo`)),
      registry.get(store.hostSkillsAtom(ENV)),
      claudeFallbackProviders,
    );
    expect(combined.map((skill) => skill.name)).toEqual(["reframe"]);

    unmountHost();
    unmountProject();
  });

  it("keeps scanned skills across disconnect and reconnect without vanishing", async () => {
    const { statusAtom, store, registry } = makeFixture({
      browse: async (root) => {
        if (root === "~/.agent-board/pstack-t3/skills/") {
          return [{ name: "sharpen", fullPath: "/home/.agent-board/pstack-t3/skills/sharpen" }];
        }
        if (root === "/repo/.agents/skills/") {
          return [{ name: "repo-check", fullPath: "/repo/.agents/skills/repo-check" }];
        }
        return [];
      },
      readFile: async (_cwd, path) => {
        if (path.endsWith("/sharpen/SKILL.md")) return "---\nname: sharpen\n---\n";
        if (path.endsWith("/repo-check/SKILL.md")) return "---\nname: repo-check\n---\n";
        return null;
      },
    });
    const unmountHost = registry.mount(store.hostSkillsAtom(ENV));
    const unmountProject = registry.mount(store.projectSkillsAtom(`${ENV}\0/repo`));
    store.trigger(registry);
    await flushAsync();

    expect(registry.get(store.hostSkillsAtom(ENV))?.map((skill) => skill.name)).toEqual([
      "sharpen",
    ]);
    expect(
      registry.get(store.projectSkillsAtom(`${ENV}\0/repo`))?.map((skill) => skill.name),
    ).toEqual(["repo-check"]);

    registry.set(statusAtom, { kind: "offline" });
    expect(registry.get(store.hostSkillsAtom(ENV))?.map((skill) => skill.name)).toEqual([
      "sharpen",
    ]);
    expect(
      registry.get(store.projectSkillsAtom(`${ENV}\0/repo`))?.map((skill) => skill.name),
    ).toEqual(["repo-check"]);

    registry.set(statusAtom, { kind: "connected", environmentId: ENV });
    await flushAsync();
    expect(registry.get(store.hostSkillsAtom(ENV))?.map((skill) => skill.name)).toEqual([
      "sharpen",
    ]);
    expect(
      registry.get(store.projectSkillsAtom(`${ENV}\0/repo`))?.map((skill) => skill.name),
    ).toEqual(["repo-check"]);

    unmountHost();
    unmountProject();
  });

  it("preserves the Claude fallback on transient browse failure and recovers on reconnect", async () => {
    let offline = true;
    const { statusAtom, store, registry } = makeFixture({
      browse: async (root) => {
        if (offline) throw new Error("WebSocket disconnected");
        if (root === "~/.agent-board/pstack-t3/skills/") {
          return [{ name: "recovered", fullPath: "/home/.agent-board/pstack-t3/skills/recovered" }];
        }
        return [];
      },
      readFile: async (_cwd, path) =>
        path.endsWith("/recovered/SKILL.md") ? "---\nname: recovered\n---\n" : null,
    });

    const unmountHost = registry.mount(store.hostSkillsAtom(ENV));
    store.trigger(registry);
    await flushAsync();

    expect(registry.get(store.hostSkillsAtom(ENV))).toBeNull();
    const fallbackCombined = combineMobileAgentSkills(
      null,
      registry.get(store.hostSkillsAtom(ENV)),
      claudeFallbackProviders,
    );
    expect(fallbackCombined.map((skill) => skill.name)).toEqual(["reframe"]);

    offline = false;
    registry.set(statusAtom, { kind: "offline" });
    registry.set(statusAtom, { kind: "connected", environmentId: ENV });
    await flushAsync();

    expect(registry.get(store.hostSkillsAtom(ENV))?.map((skill) => skill.name)).toEqual([
      "recovered",
    ]);

    unmountHost();
  });
});
