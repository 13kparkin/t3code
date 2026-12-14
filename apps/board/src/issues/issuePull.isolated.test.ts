import { AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { boardStoreAtom } from "../state/orchestrator";
import { environmentProjects } from "../state/projects";
import { issuePullAtom, pullDepsAtom } from "./issuePull";

it("Given two rounds inside one stagger window, when the timers run, then each linked ticket is read once", async () => {
  const reads = new Array<string>();
  const tickets = JSON.stringify(
    ["T-1", "T-2"].map((key, at) => ({
      key,
      title: key,
      stage: "building",
      issue: { tracker: "github", key: `acme/app#${at + 1}` },
    })),
  );
  const deps = {
    readIssueDetail: async (
      _registry: AtomRegistry.AtomRegistry,
      _env: string,
      ref: { key: string },
    ) => {
      reads.push(ref.key);
      return { title: "t", body: "b", url: "u" };
    },
    savePulled: async () => null,
  };
  vi.useFakeTimers();
  try {
    const handlers: Array<() => void> = [];
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: (_type: string, handler: () => void) => handlers.push(handler),
      removeEventListener: () => {},
    });
    const registry = AtomRegistry.make({
      initialValues: [
        [pullDepsAtom, deps],
        [
          environmentProjects.projectsAtom,
          [{ id: "p", environmentId: "e", workspaceRoot: "/p", repositoryIdentity: null }],
        ],
        [boardStoreAtom("p/board"), { tickets, details: null }],
      ],
    });
    const unmount = registry.mount(issuePullAtom("p/board"));
    handlers[0]?.();
    await vi.advanceTimersByTimeAsync(60_000);
    unmount();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
  expect(reads.toSorted()).toEqual(["1", "2"]);
});
