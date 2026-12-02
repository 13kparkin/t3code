import { describe, expect, it } from "vite-plus/test";

import { boardRoots, explorerRoot, locate, recordedWorktree } from "./target";

const project = { title: "demo", workspaceRoot: "/work/demo/" };
const roots = boardRoots(
  project,
  [
    { key: "T-1", worktreePath: "/work/trees/t-1", base: "origin/main" },
    { key: "T-2", worktreePath: null },
    { key: "T-3" },
  ],
  (ticket) =>
    ticket.key === "T-3" ? { path: "/work/trees/t-3", found: true } : recordedWorktree(ticket),
);

describe("boardRoots", () => {
  it("Given tickets, when the roots are built, then the project comes first and each worktree follows", () => {
    expect(roots).toEqual([
      { cwd: "/work/demo", label: "demo", ticketKey: null, base: null },
      { cwd: "/work/trees/t-1", label: "T-1 worktree", ticketKey: "T-1", base: "origin/main" },
      {
        cwd: "/work/trees/t-3",
        label: "T-3 worktree (found, not recorded)",
        ticketKey: "T-3",
        base: null,
      },
    ]);
  });
});

describe("explorerRoot", () => {
  it.each([
    ["nothing is picked or chosen", null, null, "/work/demo"],
    [
      "a root is picked with no ticket chosen",
      { cwd: "/work/trees/t-1", ticketKey: null },
      null,
      "/work/trees/t-1",
    ],
    ["a ticket with a worktree is chosen", null, "T-1", "/work/trees/t-1"],
    ["a ticket without a worktree is chosen", null, "T-2", "/work/demo"],
    [
      "the project is picked after the ticket",
      { cwd: "/work/demo", ticketKey: "T-1" },
      "T-1",
      "/work/demo",
    ],
    [
      "a ticket with a worktree is chosen after a pick",
      { cwd: "/work/demo", ticketKey: null },
      "T-1",
      "/work/trees/t-1",
    ],
    [
      "a ticket without a worktree is chosen after a pick",
      { cwd: "/work/trees/t-1", ticketKey: null },
      "T-2",
      "/work/trees/t-1",
    ],
    ["the picked root is gone", { cwd: "/gone", ticketKey: null }, null, "/work/demo"],
    [
      "another board's pick has the chosen ticket's key",
      { cwd: "/gone", ticketKey: "T-1" },
      "T-1",
      "/work/trees/t-1",
    ],
  ])("Given %s, then the explorer shows the right root", (_, pick, ticketKey, cwd) => {
    expect(explorerRoot(roots, pick, ticketKey)?.cwd).toBe(cwd);
  });
});

describe("locate", () => {
  it("Given a path in the project, when it is located, then the root holds it and the path is relative to it", () => {
    expect(locate(roots, "/work/demo/b.md")?.path).toBe("b.md");
  });

  it("Given a path that climbs out of a root with .., when it is located, then it is null", () => {
    expect(locate(roots, "/work/demo/../../home/me/secret.png")).toBeNull();
  });

  it("Given a path outside every root, when it is located, then it is null", () => {
    expect(locate(roots, "/elsewhere/a.md")).toBeNull();
  });
});
