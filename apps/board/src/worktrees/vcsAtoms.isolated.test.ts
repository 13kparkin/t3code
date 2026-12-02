import { EnvironmentId } from "@t3tools/contracts";
import { AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

const engine = vi.hoisted(() => {
  const threads: Array<{ worktreePath: string; branch: string }> = [];
  return { stdout: "", threads };
});

vi.mock("../connection/bridge", () => ({
  engineBridge: { listGitWorktrees: () => Promise.resolve(engine.stdout) },
}));
vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("@t3tools/client-runtime/state/vcs", () => ({ createVcsEnvironmentAtoms: () => ({}) }));
vi.mock("../state/projects", async () => {
  const { Atom } = await import("effect/reactivity");
  const snapshot = Atom.make(() => ({ threads: [...engine.threads] }));
  return { engineEnvironmentIdAtom: Atom.make("e"), environmentSnapshotAtom: () => snapshot };
});
const { environmentSnapshotAtom } = await import("../state/projects");
const { worktreesOnDiskAtom } = await import("./vcsAtoms");

const record = (path: string, branch: string) =>
  `worktree ${path}\0HEAD 1\0branch refs/heads/${branch}\0\0`;

it("Given git's list is on screen, when a thread takes a new worktree, then git is listed again", async () => {
  const environmentId = EnvironmentId.make("e");
  const registry = AtomRegistry.make();
  const atom = worktreesOnDiskAtom(JSON.stringify([environmentId, "/repo"]));
  const listing = (size: number) =>
    new Promise<ReadonlyArray<string>>((resolve) => {
      registry.subscribe(
        atom,
        (onDisk) => {
          if (onDisk?.size === size) resolve([...onDisk.keys()]);
        },
        { immediate: true },
      );
    });
  engine.stdout = record("/repo", "main");
  expect(await listing(0)).toEqual([]);

  engine.stdout += record("/w/a", "feat/a");
  const relisted = listing(1);
  engine.threads.push({ worktreePath: "/w/a", branch: "feat/a" });
  registry.refresh(environmentSnapshotAtom(environmentId));
  expect(await relisted).toEqual(["/w/a"]);
});
