import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => {
  // The board's modules read the desktop bridge on import; this test never calls it.
  Object.assign(globalThis, { window: { board: {} } });
  const skill = (name: string) => ({ name, path: `/skills/${name}/SKILL.md`, enabled: true });
  return { env: "env", skill };
});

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
      projectsAtom: Atom.make([]),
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

import { templateSkillsAtom } from "./reviews";

it("Given Claude skills on a board instance, when the editor lists skills, then they show with the user's own Claude skills", () => {
  expect(AtomRegistry.make().get(templateSkillsAtom)).toEqual([
    { name: "pstack-t3:no-comments", projects: [] },
    { name: "simplify", projects: [] },
  ]);
});
