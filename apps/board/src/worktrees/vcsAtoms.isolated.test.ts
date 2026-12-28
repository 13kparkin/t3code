import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EMPTY_SHELL_STATE } from "@t3tools/client-runtime/state/shell";
import * as Option from "effect/Option";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { engineBridge } from "../connection/bridge";
import {
  engineEnvironmentIdAtom,
  environmentShell,
  environmentSnapshotAtom,
} from "../state/projects";
import { worktreesOnDiskAtom } from "./vcsAtoms";

const record = (path: string, branch: string) =>
  `worktree ${path}\0HEAD 1\0branch refs/heads/${branch}\0\0`;

it("Given git's list is on screen, when a thread takes a new worktree, then git is listed again", async () => {
  let stdout = "";
  using _git = vi
    .spyOn(engineBridge, "listGitWorktrees")
    .mockImplementation(() => Promise.resolve(stdout));
  const environmentId = EnvironmentId.make("e");
  // SAFETY: the board reads only `threads` from the snapshot.
  const shell = { ...EMPTY_SHELL_STATE, snapshot: Option.some({ threads: [] } as never) };
  const registry = AtomRegistry.make({
    initialValues: [
      [engineEnvironmentIdAtom, environmentId],
      [environmentShell.stateAtom(environmentId), AsyncResult.success(shell)],
    ],
  });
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
  stdout = record("/repo", "main");
  expect(await listing(0)).toEqual([]);

  stdout += record("/w/a", "feat/a");
  const relisted = listing(1);
  // SAFETY: the board reads only `threads` from the snapshot.
  shell.snapshot = Option.some({
    threads: [{ worktreePath: "/w/a", branch: "feat/a" }],
  } as never);
  registry.refresh(environmentSnapshotAtom(environmentId));
  expect(await relisted).toEqual(["/w/a"]);
});
