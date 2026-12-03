import { ProviderDriverKind, ProviderInstanceId, type ServerSettings } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  agentsInstanceId,
  baseInstanceId,
  isBoardInstance,
  isOrchestratorInstance,
  orchestratorInstanceId,
} from "../domain/orchestratorInstanceId";
import {
  planAgentsInstance,
  PSTACK_FILES,
  planOrchestratorInstance,
  readPstack,
  standingInstructions,
} from "./orchestratorInstance";

const PLUGINS = "/home/me/.agent-board/pstack-t3";
const PSTACK = {
  potetoMode: "# Poteto mode\n\nMode body.",
  adapter: "# pstack on T3\n\nAdapter body.",
};

const checkout = (overrides: Record<string, string | null | Error> = {}) => {
  const files = new Map<string, string | null | Error>([
    [
      `${PLUGINS}/skills/poteto-mode/SKILL.md`,
      "---\nname: poteto-mode\ndisable-model-invocation: true\n---\n\n# Poteto mode\n\nMode body.\n",
    ],
    [
      `${PLUGINS}/skills/pstack-t3/SKILL.md`,
      "---\nname: pstack-t3\n---\n# pstack on T3\n\nAdapter body.\n",
    ],
    [`${PLUGINS}/agents/comment-sicko.md`, "---\nname: comment-sicko\n---\n# Comment Sicko\n"],
    [`${PLUGINS}/agents/poteto-agent.md`, "---\nname: poteto-agent\n---\n# Poteto agent\n"],
    ...Object.entries(overrides).map(([file, text]) => [`${PLUGINS}/${file}`, text] as const),
  ]);
  return async (path: string) => {
    const text = files.get(path);
    if (text instanceof Error) throw text;
    return text ?? null;
  };
};
const RULES = 'Rule one.\nUse "quotes", $HOME, `ticks`, and a \\ backslash.\n';

const TRACKER_ASK =
  '--settings "{\\"permissions\\":{\\"ask\\":[\\"mcp__t3-code__create_issue\\",\\"mcp__t3-code__comment_on_issue\\",\\"mcp__t3-code__set_issue_state\\"]}}"';

const claude = { instanceId: "claudeAgent", driver: "claudeAgent" };
const claudeAlt = ProviderInstanceId.make("claude_alt");
const claudeDriver = ProviderDriverKind.make("claudeAgent");

const instances = (
  entries: Record<string, ServerSettings["providerInstances"][ProviderInstanceId]>,
): ServerSettings["providerInstances"] =>
  Object.fromEntries(
    Object.entries(entries).map(([id, instance]) => [ProviderInstanceId.make(id), instance]),
  );

const written = (plan: ReturnType<typeof planOrchestratorInstance>) => {
  if (plan.mutation === null || plan.mutation.operation === "remove") throw new Error("no write");
  return plan.mutation.instance;
};

const decodeLaunchArgs = Schema.decodeUnknownSync(Schema.Struct({ launchArgs: Schema.String }));
const launchArgsOf = (instance: { readonly config?: unknown }) =>
  decodeLaunchArgs(instance.config).launchArgs;

describe("the orchestrator instance", () => {
  it("Given fixed rules and no instance yet, when it is planned, then the launch arguments carry poteto-mode, the adapter, and the rules in that order, then the disallowed tools", () => {
    const plan = planOrchestratorInstance({
      pluginDir: PLUGINS,
      providerInstances: instances({}),
      base: claude,
      pstack: PSTACK,
      rules: RULES,
    });
    expect(plan.instanceId).toBe("board-orchestrator-claudeAgent");
    const instance = written(plan);
    expect(instance).toMatchObject({
      driver: "claudeAgent",
      displayName: "claudeAgent (board orchestrator)",
      enabled: true,
    });
    const launchArgs = launchArgsOf(instance);
    expect(launchArgs.startsWith('--append-system-prompt "# Poteto mode\n')).toBe(true);
    expect(
      launchArgs.endsWith(
        `Rule one.\nUse \\"quotes\\", \\$HOME, \\\`ticks\\\`, and a \\\\ backslash.\n" --disallowedTools "Task,Agent" ${TRACKER_ASK}`,
      ),
    ).toBe(true);
    const at = (marker: string) => launchArgs.indexOf(marker);
    expect(at("# Poteto mode")).toBeLessThan(at("# pstack on T3"));
    expect(at("# pstack on T3")).toBeLessThan(at("Rule one."));
  });

  it("Given a checkout with all four files, when pstack is read, then the standing instructions are poteto-mode, the adapter, and the rules, with no front matter", async () => {
    const text = standingInstructions(await readPstack(checkout(), PLUGINS), "THE RULES");
    expect(text).toBe(
      "# Poteto mode\n\nMode body.\n\n# pstack on T3\n\nAdapter body.\n\nTHE RULES",
    );
  });

  it.each([
    ["missing", "agents/comment-sicko.md", null],
    ["empty", "agents/comment-sicko.md", "---\nname: comment-sicko\n---\n\n"],
    ["unreadable", "skills/pstack-t3/SKILL.md", new Error("EACCES: permission denied")],
  ])(
    "Given a checkout whose %s file is %s, when pstack is read, then it fails plainly and names the path",
    async (_, file, text) => {
      expect(PSTACK_FILES).toContain(file);
      await expect(readPstack(checkout({ [file]: text }), PLUGINS)).rejects.toThrow(
        new RegExp(`^pstack not loaded: ${PLUGINS}/${file} `),
      );
    },
  );

  it("Given an orchestrator instance that already holds these rules, when it is planned, then nothing is written", () => {
    const first = planOrchestratorInstance({
      pluginDir: PLUGINS,
      providerInstances: instances({}),
      base: claude,
      pstack: PSTACK,
      rules: RULES,
    });
    const settings = instances({
      "board-orchestrator-claudeAgent": written(first),
    });
    expect(
      planOrchestratorInstance({
        pluginDir: PLUGINS,
        providerInstances: settings,
        base: claude,
        pstack: PSTACK,
        rules: RULES,
      }),
    ).toEqual({ instanceId: "board-orchestrator-claudeAgent", mutation: null });
  });

  it("Given changed rules, when it is planned, then the same instance id is updated and no second one is added", () => {
    const first = planOrchestratorInstance({
      pluginDir: PLUGINS,
      providerInstances: instances({}),
      base: claude,
      pstack: PSTACK,
      rules: RULES,
    });
    const settings = instances({
      "board-orchestrator-claudeAgent": written(first),
    });
    const next = planOrchestratorInstance({
      pluginDir: PLUGINS,
      providerInstances: settings,
      base: claude,
      pstack: PSTACK,
      rules: "New rules.",
    });
    expect(next.instanceId).toBe("board-orchestrator-claudeAgent");
    expect(next.mutation).toMatchObject({
      operation: "upsert",
      instanceId: "board-orchestrator-claudeAgent",
    });
  });

  it("Given another account with its own home and arguments, when it is planned, then the copy keeps them and every other instance is untouched", () => {
    const providerInstances = instances({
      claude_alt: {
        driver: claudeDriver,
        displayName: "Work",
        environment: [{ name: "A", value: "1", sensitive: false }],
        config: { homePath: "/home/me/.claude-work", launchArgs: "--chrome" },
      },
      claudeAgent: { driver: claudeDriver, config: { homePath: "/home/me/.claude" } },
    });
    const before = structuredClone(providerInstances);
    const plan = planOrchestratorInstance({
      pluginDir: PLUGINS,
      providerInstances,
      base: { instanceId: claudeAlt, driver: "claudeAgent" },
      pstack: PSTACK,
      rules: "R",
    });
    expect(plan.instanceId).toBe("board-orchestrator-claude_alt");
    expect(plan.mutation).toMatchObject({
      instanceId: "board-orchestrator-claude_alt",
      instance: {
        displayName: "Work (board orchestrator)",
        environment: [
          { name: "A", value: "1", sensitive: false },
          { name: "CLAUDE_CODE_PLUGIN_DIRS", value: PLUGINS, sensitive: false },
        ],
        config: { homePath: "/home/me/.claude-work" },
      },
    });
    const launchArgs = launchArgsOf(written(plan));
    expect(launchArgs.startsWith('--chrome --append-system-prompt "# Poteto mode\n')).toBe(true);
    expect(launchArgs.endsWith(`\n\nR" --disallowedTools "Task,Agent" ${TRACKER_ASK}`)).toBe(true);
    expect(providerInstances).toEqual(before);
  });

  it("Given an orchestrator instance id, when it is read back, then it names the instance it copies", () => {
    expect(isOrchestratorInstance(orchestratorInstanceId("claude_alt"))).toBe(true);
    expect(isOrchestratorInstance("claudeAgent")).toBe(false);
    expect(baseInstanceId(orchestratorInstanceId("claude_alt"))).toBe("claude_alt");
    expect(baseInstanceId("claudeAgent")).toBe("claudeAgent");
  });
  it("Given a Claude instance, when the orchestrator and agents instances are planned, then each loads the pstack-t3 folder and only the orchestrator carries the rules", () => {
    const providerInstances = instances({
      claudeAgent: {
        driver: claudeDriver,
        environment: [{ name: "A", value: "1", sensitive: false }],
      },
    });
    const orchestrator = written(
      planOrchestratorInstance({
        providerInstances,
        base: claude,
        pstack: PSTACK,
        rules: "R",
        pluginDir: PLUGINS,
      }),
    );
    const agentsPlan = planAgentsInstance({ providerInstances, base: claude, pluginDir: PLUGINS });
    const agents = written(agentsPlan);

    const env = [
      { name: "A", value: "1", sensitive: false },
      { name: "CLAUDE_CODE_PLUGIN_DIRS", value: PLUGINS, sensitive: false },
    ];
    expect(orchestrator.environment).toEqual(env);
    expect(agents.environment).toEqual(env);
    expect(agentsPlan.instanceId).toBe("board-agents-claudeAgent");
    expect(agentsInstanceId("claudeAgent")).toBe("board-agents-claudeAgent");
    expect(agents.config).toEqual({ launchArgs: TRACKER_ASK });
    expect(launchArgsOf(orchestrator)).toContain("--append-system-prompt");
    expect(isBoardInstance("board-agents-claudeAgent")).toBe(true);
    expect(isBoardInstance("board-orchestrator-claudeAgent")).toBe(true);
    expect(isBoardInstance("claudeAgent")).toBe(false);
  });

  it("Given instances that already load the folder, when they are planned again, then nothing is written", () => {
    const first = planAgentsInstance({
      providerInstances: instances({}),
      base: claude,
      pluginDir: PLUGINS,
    });
    const orch = planOrchestratorInstance({
      providerInstances: instances({}),
      base: claude,
      pstack: PSTACK,
      rules: "R",
      pluginDir: PLUGINS,
    });
    const settings = instances({
      "board-agents-claudeAgent": written(first),
      "board-orchestrator-claudeAgent": written(orch),
    });

    expect(
      planAgentsInstance({ providerInstances: settings, base: claude, pluginDir: PLUGINS })
        .mutation,
    ).toBeNull();
    expect(
      planOrchestratorInstance({
        providerInstances: settings,
        base: claude,
        pstack: PSTACK,
        rules: "R",
        pluginDir: PLUGINS,
      }).mutation,
    ).toBeNull();
    expect(
      planAgentsInstance({ providerInstances: settings, base: claude, pluginDir: "/moved" })
        .mutation,
    ).not.toBeNull();
  });
});
