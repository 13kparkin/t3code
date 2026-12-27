import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { AGENTS_SCOPE } from "./agentSkills";
import {
  combineSkillRoots,
  DEFAULT_PSTACK_DIR,
  type EngineSkillPort,
  fallbackPstackSkillsFromProviders,
  resolveEnginePstackDir,
  scanEngineSkillRoot,
} from "./engineSkills";

describe("engineSkills", () => {
  it("Given board-* providerInstances with CLAUDE_CODE_PLUGIN_DIRS, when resolving pstack dir, then the configured path wins over default", () => {
    const instances = {
      [ProviderInstanceId.make("claude-1")]: {
        driver: ProviderDriverKind.make("claudeAgent"),
        environment: [
          { name: "CLAUDE_CODE_PLUGIN_DIRS", value: "/ignored/non-board", sensitive: false },
        ],
      },
      [ProviderInstanceId.make("board-orchestrator-claude-1")]: {
        driver: ProviderDriverKind.make("claudeAgent"),
        environment: [
          { name: "CLAUDE_CODE_PLUGIN_DIRS", value: "/custom/pstack-t3/", sensitive: false },
        ],
      },
    } as unknown as ServerSettings["providerInstances"];
    expect(resolveEnginePstackDir(instances)).toBe("/custom/pstack-t3");
    expect(resolveEnginePstackDir(undefined)).toBe(DEFAULT_PSTACK_DIR);
  });

  it("Given a mocked EngineSkillPort with bounded concurrency, when scanning a root, then concurrency never exceeds the cap and missing files/roots fall back cleanly", async () => {
    let active = 0;
    let peak = 0;
    const files: Record<string, string> = {
      "/pstack/skills/reframe/SKILL.md":
        "---\nname: reframe\ndescription: Expert words\ndisable-model-invocation: true\n---\n",
      "/pstack/skills/hidden/SKILL.md": "---\nname: hidden\nuser-invocable: false\n---\n",
      "/pstack/skills/sharpen/SKILL.md": "---\nname: sharpen\ndescription: Stress test\n---\n",
      "/pstack/skills/no-prose/SKILL.md": "---\nname: no-prose\ndescription: Concise output\n---\n",
    };
    const port: EngineSkillPort = {
      browse: async (root) => {
        if (root === "/missing/") throw new Error("ENOENT");
        return [
          { name: "reframe", fullPath: "/pstack/skills/reframe" },
          { name: "hidden", fullPath: "/pstack/skills/hidden" },
          { name: "empty", fullPath: "/pstack/skills/empty" },
          { name: "sharpen", fullPath: "/pstack/skills/sharpen" },
          { name: "no-prose", fullPath: "/pstack/skills/no-prose" },
        ];
      },
      readFile: async (_cwd, path) => {
        active += 1;
        peak = Math.max(peak, active);
        await Promise.resolve();
        active -= 1;
        return files[path] ?? null;
      },
    };

    expect(await scanEngineSkillRoot(port, "/repo", "/missing/", 2)).toEqual([]);
    const skills = await scanEngineSkillRoot(port, "/repo", "/pstack/skills/", 2);
    expect(peak).toBeLessThanOrEqual(2);
    expect(skills.map((skill) => skill.name)).toEqual(["reframe", "hidden", "sharpen", "no-prose"]);
    expect(skills[0]?.userInvocationOnly).toBe(true);
    expect(skills[1]?.userInvocable).toBe(false);
  });

  it("Given project, home, and pstack roots, when combined, then project wins over home which wins over pstack", () => {
    const combined = combineSkillRoots([
      [
        {
          name: "reframe",
          path: "/repo/.agents/skills/reframe/SKILL.md",
          scope: AGENTS_SCOPE,
          enabled: true,
        },
      ],
      [
        {
          name: "reframe",
          path: "/home/.agents/skills/reframe/SKILL.md",
          scope: AGENTS_SCOPE,
          enabled: true,
        },
        {
          name: "recall",
          path: "/home/.agents/skills/recall/SKILL.md",
          scope: AGENTS_SCOPE,
          enabled: true,
        },
      ],
      [
        {
          name: "recall",
          path: "/pstack/skills/recall/SKILL.md",
          scope: AGENTS_SCOPE,
          enabled: true,
        },
        {
          name: "sharpen",
          path: "/pstack/skills/sharpen/SKILL.md",
          scope: AGENTS_SCOPE,
          enabled: true,
        },
      ],
    ]);
    expect(combined.map((skill) => [skill.name, skill.path])).toEqual([
      ["reframe", "/repo/.agents/skills/reframe/SKILL.md"],
      ["recall", "/home/.agents/skills/recall/SKILL.md"],
      ["sharpen", "/pstack/skills/sharpen/SKILL.md"],
    ]);
  });

  it("Given Claude provider pstack-t3:* skills in memory, when building fallback skills, then bare names and invocation flags are preserved", () => {
    const providers = [
      {
        instanceId: ProviderInstanceId.make("board-orchestrator-claude-1"),
        driver: ProviderDriverKind.make("claudeAgent"),
        skills: [
          {
            name: "pstack-t3:reframe",
            path: "/home/.agent-board/pstack-t3/skills/reframe/SKILL.md",
            description: "Expert words",
            enabled: true,
            userInvocationOnly: true,
          },
          {
            name: "pstack-t3:secret-internal",
            path: "/home/.agent-board/pstack-t3/skills/secret-internal/SKILL.md",
            enabled: true,
            userInvocable: false,
          },
          {
            name: "unrelated",
            path: "/home/.claude/skills/unrelated/SKILL.md",
            enabled: true,
          },
        ],
      },
    ] as unknown as ReadonlyArray<ServerProvider>;

    const fallback = fallbackPstackSkillsFromProviders(providers);
    expect(fallback).toEqual([
      {
        name: "reframe",
        path: "/home/.agent-board/pstack-t3/skills/reframe/SKILL.md",
        scope: AGENTS_SCOPE,
        enabled: true,
        description: "Expert words",
        userInvocationOnly: true,
      },
      {
        name: "secret-internal",
        path: "/home/.agent-board/pstack-t3/skills/secret-internal/SKILL.md",
        scope: AGENTS_SCOPE,
        enabled: true,
        userInvocable: false,
      },
    ]);
  });
});
