import { AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { chooseTicket, panelAtom, ticketChoiceAtom } from "../browser/panel";
import { openTicketChanges, previewInput } from "./changesView";
import { filesViewAtom } from "../state/filesView";

describe("openTicketChanges", () => {
  it("Given a ticket with a worktree, when its changes open, then its details show and its branch diff opens in the main view", () => {
    const registry = AtomRegistry.make();

    openTicketChanges(registry, { key: "T-1", worktreePath: "/work/trees/t-1/", base: "main" });

    expect(registry.get(panelAtom)).toMatchObject({ open: true, tab: "ticket" });
    expect(registry.get(ticketChoiceAtom)).toEqual({ threadId: null, ticketKey: "T-1" });
    expect(registry.get(filesViewAtom)).toMatchObject({
      active: { cwd: "/work/trees/t-1", path: "", diff: { kind: "branch-range", baseRef: "main" } },
    });
  });

  it("Given an agent chosen on a ticket, when that ticket's changes open, then the agent stays chosen, and another ticket's clears it", () => {
    const registry = AtomRegistry.make();
    chooseTicket(registry, { threadId: "th-1", ticketKey: "T-1" });

    openTicketChanges(registry, { key: "T-1", worktreePath: "/w/t-1", base: "main" });
    expect(registry.get(ticketChoiceAtom)).toEqual({ threadId: "th-1", ticketKey: "T-1" });

    openTicketChanges(registry, { key: "T-2", worktreePath: "/w/t-2", base: "main" });
    expect(registry.get(ticketChoiceAtom)).toEqual({ threadId: null, ticketKey: "T-2" });
  });

  it("Given a ticket with no worktree, when its changes open, then nothing changes", () => {
    const registry = AtomRegistry.make();

    openTicketChanges(registry, { key: "T-1", worktreePath: null, base: "main" });

    expect(registry.get(filesViewAtom).tabs).toEqual([]);
    expect(registry.get(panelAtom).tab).toBe("chat");
  });
});

describe("previewInput", () => {
  it("Given each source, when the request is built, then commits go by sha and branch ranges carry their base", () => {
    expect(previewInput("/p", { kind: "working-tree" }, false)).toEqual({
      cwd: "/p",
      sourceKind: "working-tree",
      ignoreWhitespace: false,
    });
    expect(previewInput("/p", { kind: "branch-range", baseRef: "main" }, true)).toEqual({
      cwd: "/p",
      sourceKind: "branch-range",
      ignoreWhitespace: true,
      baseRef: "main",
    });
    expect(previewInput("/p", { kind: "branch-range", baseRef: null }, false)).toEqual({
      cwd: "/p",
      sourceKind: "branch-range",
      ignoreWhitespace: false,
    });
    expect(previewInput("/p", { kind: "commit", sha: "abc" }, false)).toEqual({
      cwd: "/p",
      commitSha: "abc",
      ignoreWhitespace: false,
    });
  });
});
