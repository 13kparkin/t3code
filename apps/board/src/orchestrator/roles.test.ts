import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { ServerProvider } from "@t3tools/contracts/server";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { withRuns } from "../domain/roleRegistry";
import { pickableInstances } from "../providers/providers";
import { PSTACK_FILES } from "./orchestratorInstance";
import {
  REGISTRY_TEXT,
  registryText,
  type RoleContext,
  type RolePicks,
  resolveRoles,
  roleTargetProblem,
  ROLES,
} from "./roles";

const NOW = Date.parse("2026-12-06T12:00:00.000Z");
const decodeProvider = Schema.decodeUnknownSync(ServerProvider);

const provider = (
  instanceId: string,
  driver: string,
  displayName: string,
  optionId: string,
  slugs: ReadonlyArray<string>,
  extra: Partial<typeof ServerProvider.Encoded> = {},
) =>
  decodeProvider({
    instanceId,
    driver,
    displayName,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-06T11:00:00.000Z",
    models: slugs.map((slug) => ({
      slug,
      name: slug,
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: optionId,
            label: "Effort",
            type: "select",
            options: ["low", "medium", "high"].map((id) => ({ id, label: id })),
          },
        ],
      },
    })),
    ...extra,
  });

const PROVIDERS = [
  provider("claudeAgent", "claudeAgent", "Claude Code", "effort", [
    "claude-opus-5-5",
    "claude-sonnet-5-5",
  ]),
  provider("codex", "codex", "Codex", "reasoningEffort", ["gpt-5.5"]),
  provider("antigravity", "antigravity", "Antigravity", "thought_level", ["gemini-4-neon"]),
  provider("grok", "grok", "Grok", "reasoning", ["grok-5"], {
    auth: { status: "unauthenticated" },
  }),
  provider("cursor", "cursor", "Cursor", "reasoning", ["composer-2"], {
    usageLimits: {
      checkedAt: "2026-12-06T11:00:00.000Z",
      windows: [
        {
          id: "totalPercentUsed",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 100,
          resetsAt: "2026-12-06T15:00:00.000Z",
        },
      ],
    },
  }),
  provider("claude-work", "claudeAgent", "Claude work", "effort", ["claude-opus-5-5"], {
    enabled: false,
  }),
];
const INSTANCES = pickableInstances(PROVIDERS, NOW);
const DRIVERS = Object.fromEntries(PROVIDERS.map((entry) => [entry.instanceId, entry.driver]));

const rolesDir = NodePath.resolve(import.meta.dirname, "../../roles");

describe("the role registry", () => {
  it("Given the registry, when it is read, then it is these 22 roles on these models", () => {
    const SONNET = ["claude-sonnet-5-5", "medium"];
    const OPUS = ["claude-opus-5-5", "medium"];
    expect(
      ROLES.map((role) => [
        role.name,
        role.t3Role,
        role.isolation,
        role.model.slug,
        role.model.effort,
      ]),
    ).toEqual([
      ["task", "implementation", "worktree", ...SONNET],
      ["designer", "design", "shared", "claude-opus-5-5", "high"],
      ["scout", "research", "shared", ...SONNET],
      ["reviewer", "review", "shared", ...SONNET],
      ["security-reviewer", "review", "shared", "claude-opus-5-5", "high"],
      ["sonic", "implementation", "shared", "claude-haiku-5-5", "low"],
      ["verifier", "test", "shared", ...SONNET],
      ["blind-mutator", "test", "shared", ...SONNET],
      ["comment-sicko", "review", "shared", ...OPUS],
      ["poteto-agent", "general", "worktree", ...OPUS],
      ["supervisor", "general", "shared", "claude-opus-5-5", "high"],
      ["egm-bootstrap-orchestrator", "general", "worktree", ...OPUS],
      ["egm-codebase-details", "review", "shared", ...OPUS],
      ["egm-comprehension", "review", "shared", ...OPUS],
      ["egm-design", "design", "shared", ...OPUS],
      ["egm-implementation-readiness", "review", "shared", ...OPUS],
      ["egm-structural", "review", "shared", ...OPUS],
      ["egm-style", "review", "shared", ...OPUS],
      ["egm-synthesizer", "general", "shared", ...OPUS],
      ["egm-zoom-out", "design", "shared", ...OPUS],
      ["call-notes", "research", "shared", ...SONNET],
      ["call-router", "research", "shared", ...SONNET],
    ]);
  });

  it("Given every registry file, when roles/ is read, then each exists and names its own role", () => {
    for (const role of ROLES) {
      const text = NodeFS.readFileSync(NodePath.join(rolesDir, role.file), "utf8");
      expect(text.split("\n")[1]).toBe(`name: ${role.name}`);
    }
    expect(NodeFS.readdirSync(rolesDir).toSorted()).toEqual(
      ROLES.map((role) => role.file).toSorted(),
    );
  });

  // pstack-t3's own agent files are about 2 KB, so a copy pasted back in fails the size check.
  it.each(PSTACK_FILES.flatMap((file) => /^agents\/(.+)\.md$/.exec(file)?.[1] ?? []))(
    "Given pstack-t3 defines %s, when its board role file is read, then it points at pstack's file and holds no copy",
    (name) => {
      const text = NodeFS.readFileSync(NodePath.join(rolesDir, `${name}.md`), "utf8");
      expect(text).toContain(`<checkout>/agents/${name}.md`);
      expect(text).toContain("pstack not loaded");
      expect(text.length).toBeLessThan(1_200);
    },
  );

  it("Given pstack is read live, when the board app is read, then it bundles no pstack skills", () => {
    expect(NodeFS.existsSync(NodePath.resolve(rolesDir, "../pstack"))).toBe(false);
  });

  it("Given no omp-only front matter keys, when roles/ is read, then none carries tools, model, spawns, or thinking-level", () => {
    for (const role of ROLES) {
      const text = NodeFS.readFileSync(NodePath.join(rolesDir, role.file), "utf8");
      const frontMatter = text.slice(0, text.indexOf("\n---\n", 4));
      expect(frontMatter).not.toMatch(/^(tools|model|spawns|thinking-level|output):/m);
    }
  });
});

describe("resolving role targets", () => {
  const context: RoleContext = {
    instances: INSTANCES,
    drivers: DRIVERS,
    boardInstanceId: "claudeAgent",
    nowMs: NOW,
  };
  const neon = { instanceId: "antigravity", model: "gemini-4-neon", effort: "high" };

  it.each<[string, string, RolePicks, RoleContext, string, string, string | null]>([
    [
      "a board pick wins over the all-boards pick, with Codex's own effort option",
      "reviewer",
      {
        board: { reviewer: { instanceId: "codex", model: "gpt-5.5", effort: "high" } },
        allBoards: { reviewer: neon },
      },
      context,
      "board",
      '{"providerInstanceId":"codex","model":"gpt-5.5","options":{"reasoningEffort":"high"}}',
      null,
    ],
    [
      "the all-boards pick comes next, with Antigravity's thought_level",
      "reviewer",
      { allBoards: { reviewer: neon } },
      context,
      "all-boards",
      '{"providerInstanceId":"antigravity","model":"gemini-4-neon","options":{"thought_level":"high"}}',
      null,
    ],
    [
      "a pick on a signed-out provider is kept, with the cause",
      "reviewer",
      { board: { reviewer: { instanceId: "grok", model: "grok-5", effort: "low" } } },
      context,
      "board",
      '{"providerInstanceId":"grok","model":"grok-5","options":{"reasoning":"low"}}',
      "Grok is signed out.",
    ],
    [
      "a pick on a provider whose usage ran out is kept, with when it resets",
      "reviewer",
      { allBoards: { reviewer: { instanceId: "cursor", model: "composer-2" } } },
      context,
      "all-boards",
      '{"providerInstanceId":"cursor","model":"composer-2"}',
      "Cursor usage has run out, resets in 3h.",
    ],
    [
      "a pick with no instance runs on the board's, and Claude Code runs on its agents copy",
      "task",
      { board: { task: { model: "claude-opus-5-5", effort: "high" } } },
      context,
      "board",
      '{"providerInstanceId":"board-agents-claudeAgent","model":"claude-opus-5-5","options":{"effort":"high"}}',
      null,
    ],
    [
      "a pick with no instance on a Codex board runs on Codex itself",
      "task",
      { board: { task: { model: "gpt-5.5" } } },
      { ...context, boardInstanceId: "codex" },
      "board",
      '{"providerInstanceId":"codex","model":"gpt-5.5"}',
      null,
    ],
    [
      "a Claude pick on an instance that is off still runs on its agents copy",
      "reviewer",
      { board: { reviewer: { instanceId: "claude-work", model: "claude-opus-5-5" } } },
      context,
      "board",
      '{"providerInstanceId":"board-agents-claude-work","model":"claude-opus-5-5"}',
      "claude-work is not on.",
    ],
    [
      "with no pick a role keeps its own model",
      "reviewer",
      {},
      context,
      "built-in",
      '{"providerInstanceId":"board-agents-claudeAgent","model":"claude-sonnet-5-5","options":{"effort":"medium"}}',
      null,
    ],
    [
      "with no pick a model the board's instance does not offer falls back to the orchestrator's",
      "sonic",
      {},
      context,
      "built-in",
      '{"providerInstanceId":"board-agents-claudeAgent"}',
      "claude-haiku-5-5 is not offered by claudeAgent, so it uses the orchestrator's model",
    ],
  ])(
    "Given %s, when the roles resolve, then the target and note are these",
    (_case, name, picks, at, source, target, note) => {
      const role = resolveRoles(ROLES, picks, at).find((entry) => entry.name === name);
      expect([role?.source, JSON.stringify(role?.target), role?.note]).toEqual([
        source,
        target,
        note,
      ]);
    },
  );
});

describe("where a role runs", () => {
  const context: RoleContext = {
    instances: INSTANCES,
    drivers: DRIVERS,
    boardInstanceId: "claudeAgent",
    nowMs: NOW,
  };
  const neon = { instanceId: "antigravity", model: "gemini-4-neon" };

  it.each<[string, string, boolean, RolePicks, RoleContext, "cloud" | "local"]>([
    ["Prefer cloud off keeps a Claude role local", "task", false, {}, context, "local"],
    ["Prefer cloud on moves a Claude role to the cloud", "task", true, {}, context, "cloud"],
    [
      "a role picked on Neon runs in the cloud when Prefer cloud is on",
      "designer",
      true,
      { board: { designer: neon } },
      context,
      "cloud",
    ],
    [
      "call-notes stays local on Antigravity, because it reads recordings on this machine",
      "call-notes",
      true,
      { board: { "call-notes": neon } },
      context,
      "local",
    ],
    [
      "call-notes stays local on Claude, because it reads recordings on this machine",
      "call-notes",
      true,
      {},
      context,
      "local",
    ],
    [
      "a role with no pick on a Codex board stays local",
      "task",
      true,
      {},
      { ...context, boardInstanceId: "codex" },
      "local",
    ],
    [
      "a Claude pick on an instance that is off is still a cloud row, and waits there",
      "reviewer",
      true,
      { board: { reviewer: { instanceId: "claude-work", model: "claude-opus-5-5" } } },
      context,
      "cloud",
    ],
    [
      "no provider known yet stays local",
      "task",
      true,
      {},
      { ...context, boardInstanceId: null },
      "local",
    ],
  ])(
    "Given %s, when the registry is written, then the row reads it",
    (_case, name, preferCloud, picks, at, runs) => {
      const row = registryText(resolveRoles(ROLES, picks, at), preferCloud)
        .split("\n")
        .find((line) => line.startsWith(`| \`${name}\` |`));
      expect(row?.endsWith(` | \`${runs}\` |`)).toBe(true);
    },
  );
});

describe("flipping Prefer cloud on a written registry", () => {
  const at: RoleContext = {
    instances: INSTANCES,
    drivers: DRIVERS,
    boardInstanceId: "claudeAgent",
    nowMs: NOW,
  };

  it.each([
    ["no picks", {}],
    [
      "a Codex and an off Claude pick",
      {
        board: {
          reviewer: { instanceId: "codex", model: "gpt-5.5" },
          task: { instanceId: "claude-work", model: "claude-opus-5-5" },
        },
      },
    ],
  ])(
    "Given %s, when the switch flips, then it reads as the registry written with the switch",
    (_case, picks) => {
      const roles = resolveRoles(ROLES, picks, at);
      expect(withRuns(registryText(roles, false), true, DRIVERS)).toBe(registryText(roles, true));
      expect(withRuns(registryText(roles, true), false, DRIVERS)).toBe(registryText(roles, false));
    },
  );
});

describe("checking a role target", () => {
  const context: RoleContext = {
    instances: INSTANCES,
    drivers: DRIVERS,
    boardInstanceId: "claudeAgent",
    nowMs: NOW,
  };

  it.each([
    ["reviewer", { model: "claude-opus-5-5", effort: "high" }, null],
    ["reviewer", { model: "claude-opus-5-5" }, null],
    ["nobody", { model: "claude-opus-5-5" }, "nobody is not a role in the registry."],
    ["reviewer", null, null],
    ["nobody", null, "nobody is not a role in the registry."],
    ["reviewer", { model: "claude-fable-5-2" }, "claudeAgent does not offer claude-fable-5-2."],
    [
      "reviewer",
      { model: "claude-opus-5-5", effort: "max" },
      "claude-opus-5-5 has no effort max. Pick one of low, medium, high.",
    ],
    ["reviewer", { instanceId: "grok", model: "grok-5" }, "Grok is signed out."],
    [
      "reviewer",
      { instanceId: "board-agents-claudeAgent", model: "claude-opus-5-5" },
      "board-agents-claudeAgent is not on. Instances on: antigravity, claudeAgent, codex, cursor, grok.",
    ],
  ])("Given %s on %j, when checked, then the problem is %j", (role, pick, problem) => {
    expect(roleTargetProblem(role, pick, context)).toBe(problem);
  });

  it("Given no provider, when checked, then it says nothing can be checked", () => {
    expect(
      roleTargetProblem(
        "reviewer",
        { model: "claude-opus-5-5" },
        { ...context, boardInstanceId: null },
      ),
    ).toBe("No provider is running to check the model against.");
  });

  it("Given an offered model whose usage window is at 100% with a future reset, when checked for saving, then roleTargetProblem returns null while resolveRoles keeps the warning note", () => {
    const resetsAt = new Date(NOW + 2 * 60 * 60 * 1000).toISOString();
    const exhaustedContext: RoleContext = {
      ...context,
      instances: [
        {
          instanceId: "antigravity",
          name: "Antigravity",
          signIn: "signed-in",
          unavailable: null,
          offered: ["gemini-4-neon"],
          models: [
            {
              slug: "gemini-4-neon",
              effort: { id: "thought_level", choices: [{ id: "high" }] },
              usageOut: { resetsAt },
            },
          ],
        },
      ],
      drivers: { antigravity: "antigravity" },
      boardInstanceId: "antigravity",
    };
    const pick = { instanceId: "antigravity", model: "gemini-4-neon", effort: "high" };
    expect(roleTargetProblem("reviewer", pick, exhaustedContext)).toBeNull();
    const resolved = resolveRoles(ROLES, { board: { reviewer: pick } }, exhaustedContext);
    const reviewer = resolved.find((entry) => entry.name === "reviewer");
    expect(reviewer?.note).toContain("Antigravity usage has run out");
  });

  it("Given a usageOut entry whose resetsAt has already passed, when resolveRoles runs, then no exhausted warning note is attached", () => {
    const expiredContext: RoleContext = {
      ...context,
      instances: [
        {
          instanceId: "antigravity",
          name: "Antigravity",
          signIn: "signed-in",
          unavailable: null,
          offered: ["gemini-4-neon"],
          models: [
            {
              slug: "gemini-4-neon",
              effort: { id: "thought_level", choices: [{ id: "high" }] },
              usageOut: { resetsAt: new Date(NOW - 60_000).toISOString() },
            },
          ],
        },
      ],
      drivers: { antigravity: "antigravity" },
      boardInstanceId: "antigravity",
    };
    const pick = { instanceId: "antigravity", model: "gemini-4-neon", effort: "high" };
    const resolved = resolveRoles(ROLES, { board: { reviewer: pick } }, expiredContext);
    const reviewer = resolved.find((entry) => entry.name === "reviewer");
    expect(reviewer?.note).toBeNull();
  });
});

describe("off-board AC2 registry baseline (origin/main)", () => {
  it("Given a board with supervisors off, when REGISTRY_TEXT and resolved registry render, then they match the pre-supervisor baseline", () => {
    const context: RoleContext = {
      instances: INSTANCES,
      drivers: DRIVERS,
      boardInstanceId: "claudeAgent",
      nowMs: NOW,
    };
    const sha = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");
    expect(sha(REGISTRY_TEXT)).toMatchInlineSnapshot(
      `"0aa1f9375ca69daa16f5be1d000081f91ebed85b98a4c6b9b324bb76eef820a6"`,
    );
    expect(sha(registryText(resolveRoles(ROLES, {}, context), false))).toMatchInlineSnapshot(
      `"830aff47b4de49618458e502f41f1a50f9c8f97571e616bcbcc428ea76a99565"`,
    );
    expect(sha(registryText(resolveRoles(ROLES, {}, context), true))).toMatchInlineSnapshot(
      `"b5bdacf525ec1ae5ddf2c6f7503489a3cf2587bcd92dc09382d91c5f80db885a"`,
    );
  });

  it("Given supervisors on, when the registry resolves on a Claude or Codex board, then supervisor stays local and steers off Codex to Claude or Antigravity", () => {
    const claudeCtx: RoleContext = {
      instances: INSTANCES,
      drivers: DRIVERS,
      boardInstanceId: "claudeAgent",
      nowMs: NOW,
    };
    const onText = registryText(resolveRoles(ROLES, {}, claudeCtx), true, true);
    const supRow = onText.split("\n").find((line) => line.startsWith("| `supervisor` |"));
    expect(supRow).toBeDefined();
    expect(supRow?.endsWith(" | `local` |")).toBe(true);
    expect(onText).toContain("The orchestrator and a `supervisor` start a `cloud` row");

    const codexCtx: RoleContext = { ...claudeCtx, boardInstanceId: "codex" };
    const supOnCodex = resolveRoles(ROLES, {}, codexCtx).find((role) => role.name === "supervisor");
    expect(supOnCodex?.target.providerInstanceId).toBe("board-agents-claudeAgent");
    expect(supOnCodex?.note).toBeNull();

    const agyOnlyCtx: RoleContext = {
      instances: INSTANCES.filter((entry) => entry.instanceId !== "claudeAgent"),
      drivers: DRIVERS,
      boardInstanceId: "codex",
      nowMs: NOW,
    };
    const supOnAgy = resolveRoles(ROLES, {}, agyOnlyCtx).find((role) => role.name === "supervisor");
    expect(supOnAgy?.target.providerInstanceId).toBe("antigravity");
    expect(supOnAgy?.target.model).toBe("gemini-4-neon");
    expect(supOnAgy?.note).toBeNull();
  });
});
