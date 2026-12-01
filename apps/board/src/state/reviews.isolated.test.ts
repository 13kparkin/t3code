import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => {
  // The board's modules read the desktop bridge on import, and setTicketSkill saves local state through it.
  Object.assign(globalThis, {
    window: { board: { readLocalState: async () => "{}", writeLocalState: async () => {} } },
  });
  const skill = (name: string) => ({ name, path: `/skills/${name}/SKILL.md`, enabled: true });
  const board = (folder: string, orchestratorThreadId: string | null, archived = false) => ({
    ok: true,
    folder,
    board: { orchestratorThreadId, archived },
  });
  const boards = [board("running", "t-run"), board("stopped", null), board("old", "t-old", true)];
  const sent: Array<[string | null, string]> = [];
  return { env: "env", skill, boards, sent };
});

vi.mock("../store/boardFiles", async (original) => ({
  ...(await original<typeof import("../store/boardFiles")>()),
  projectSkillNames: async () => [],
  listBoards: async () => mocks.boards,
  updateBoard: async (...[, , folder]: Parameters<typeof updateBoard>) =>
    mocks.boards.find((listed) => listed.folder === folder)?.board,
}));
vi.mock("../foryou/actions", () => ({
  messageOrchestrator: async (...[, , threadId, text]: Parameters<typeof messageOrchestrator>) => {
    await Promise.resolve();
    mocks.sent.push([threadId, await text()]);
    return null;
  },
}));

vi.mock("../connection/runtime", async () => {
  const Layer = await import("effect/Layer");
  return { connectionAtomRuntime: Atom.runtime(Layer.empty) };
});
vi.mock("@t3tools/client-runtime/state/connections", async (original) => {
  const real = await original<typeof import("@t3tools/client-runtime/state/connections")>();
  return {
    ...real,
    createEnvironmentCatalogAtoms: (
      ...args: Parameters<typeof real.createEnvironmentCatalogAtoms>
    ) => ({
      ...real.createEnvironmentCatalogAtoms(...args),
      catalogValueAtom: Atom.make({
        entries: new Map([[mocks.env, { target: { environmentId: mocks.env } }]]),
      }),
    }),
  };
});
vi.mock("@t3tools/client-runtime/state/projects", async (original) => {
  const real = await original<typeof import("@t3tools/client-runtime/state/projects")>();
  return {
    ...real,
    createEnvironmentProjectAtoms: (
      ...args: Parameters<typeof real.createEnvironmentProjectAtoms>
    ) => ({
      ...real.createEnvironmentProjectAtoms(...args),
      projectsAtom: Atom.make([
        { id: "acme", environmentId: mocks.env, workspaceRoot: "/acme", title: "Acme" },
      ]),
    }),
  };
});
vi.mock("@t3tools/client-runtime/state/server", async (original) => {
  const real = await original<typeof import("@t3tools/client-runtime/state/server")>();
  const config = Atom.make({
    providers: [
      {
        driver: "claudeAgent",
        instanceId: "claudeAgent",
        enabled: true,
        skills: [mocks.skill("simplify")],
      },
      {
        driver: "claudeAgent",
        instanceId: "board-agents-claudeAgent",
        enabled: true,
        skills: [mocks.skill("pstack-t3:no-comments")],
      },
      { driver: "codex", instanceId: "codex", enabled: true, skills: [mocks.skill("codex-only")] },
    ],
  });
  return {
    ...real,
    createServerEnvironmentAtoms: (
      ...args: Parameters<typeof real.createServerEnvironmentAtoms>
    ) => ({
      ...real.createServerEnvironmentAtoms(...args),
      configValueAtom: () => config,
    }),
  };
});

import type { messageOrchestrator } from "../foryou/actions";
import type { updateBoard } from "../store/boardFiles";
import { setTicketSkill, templateSkillsAtom } from "./reviews";

it("Given Claude skills on a board instance, when the editor lists skills, then they show with the user's own Claude skills", () => {
  expect(AtomRegistry.make().get(templateSkillsAtom)).toEqual([
    { name: "pstack-t3:no-comments", projects: [] },
    { name: "simplify", projects: [] },
  ]);
});

it("Given a running and a stopped board, when the ticket skill is cleared and then changed twice quickly, then only the running orchestrator hears each pick current at send time", async () => {
  mocks.sent.length = 0;
  const registry = AtomRegistry.make();
  expect(await setTicketSkill(registry, null)).toBeNull();
  await Promise.all([
    setTicketSkill(registry, { name: "first-ticket", projectSkill: false }),
    setTicketSkill(registry, { name: "acme-ticket", projectSkill: true }),
  ]);
  expect(mocks.sent).toEqual([
    ["t-run", "Ticket skill: create-ticket (default)"],
    ["t-run", "Ticket skill: acme-ticket (project skill)"],
    ["t-run", "Ticket skill: acme-ticket (project skill)"],
  ]);
});
