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
  const boards = [
    board("running", "t-run"),
    board("running2", "t-run2"),
    board("stopped", null),
    board("old", "t-old", true),
  ];
  const sent: Array<[string | null, string]> = [];
  const written = new Map<string, unknown>();
  const holds: Array<{ reached: () => void; release: Promise<void> }> = [];
  return { env: "env", skill, boards, sent, written, holds };
});

vi.mock("../store/boardFiles", async (original) => ({
  ...(await original<typeof import("../store/boardFiles")>()),
  projectSkillNames: async () => [],
  listBoards: async () => mocks.boards,
  updateBoard: async (...[, , folder, fields]: Parameters<typeof updateBoard>) => {
    mocks.written.set(folder, fields.ticketSkill);
    return mocks.boards.find((listed) => listed.folder === folder)?.board;
  },
}));
vi.mock("./orchestratorMessage", () => ({
  messageOrchestrator: async (...[, , threadId, text]: Parameters<typeof messageOrchestrator>) => {
    const hold = mocks.holds.shift();
    if (hold) {
      hold.reached();
      await hold.release;
    }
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

import type { messageOrchestrator } from "./orchestratorMessage";
import type { updateBoard } from "../store/boardFiles";
import { setTicketSkill, templateSkillsAtom } from "./reviews";

it("Given Claude skills on a board instance, when the editor lists skills, then they show with the user's own Claude skills", () => {
  expect(AtomRegistry.make().get(templateSkillsAtom)).toEqual([
    { name: "pstack-t3:no-comments", projects: [] },
    { name: "simplify", projects: [] },
  ]);
});

it("Given two running boards, a stopped and an archived board, when the ticket skill is cleared and a second pick finishes while the first is still sending, then each running orchestrator hears the pick current at send time and every board.json ends on the second pick", async () => {
  mocks.sent.length = 0;
  const registry = AtomRegistry.make();
  expect(await setTicketSkill(registry, null)).toBeNull();
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  mocks.holds.push({ reached: reached.resolve, release: release.promise });
  const acme = { name: "acme-ticket", projectSkill: true };
  const first = setTicketSkill(registry, { name: "first-ticket", projectSkill: false });
  await reached.promise;
  expect(await setTicketSkill(registry, acme)).toBeNull();
  release.resolve();
  expect(await first).toBeNull();
  expect(mocks.sent).toEqual([
    ["t-run", "Ticket skill: create-ticket (default)"],
    ["t-run2", "Ticket skill: create-ticket (default)"],
    ["t-run", "Ticket skill: acme-ticket (project skill)"],
    ["t-run2", "Ticket skill: acme-ticket (project skill)"],
    ["t-run", "Ticket skill: acme-ticket (project skill)"],
    ["t-run2", "Ticket skill: acme-ticket (project skill)"],
  ]);
  expect(Object.fromEntries(mocks.written)).toEqual({
    running: acme,
    running2: acme,
    stopped: acme,
    old: acme,
  });
});
