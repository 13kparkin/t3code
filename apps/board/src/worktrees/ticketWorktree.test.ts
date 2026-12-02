import { describe, expect, it } from "vite-plus/test";

import { ticketWorktree } from "./ticketWorktree";

const onDisk = new Map([
  ["/w/recorded", "feat/other"],
  ["/w/branch", "feat/a"],
  ["/w/built", "t3code/temp"],
  ["/w/rebuilt", null],
  ["/w/orchestrator", "main-work"],
]);
const threads = [
  { id: "builder", worktreePath: "/w/built" },
  { id: "builder-2", worktreePath: "/w/rebuilt" },
  { id: "reviewer", worktreePath: "/w/orchestrator" },
  { id: "removed", worktreePath: "/w/removed" },
];
const builder = { threadId: "builder", role: "poteto-agent" };
const found = (path: string) => ({ path, found: true });

describe("ticketWorktree", () => {
  it.each([
    {
      name: "a recorded worktreePath beside a branch and a builder",
      ticket: { worktreePath: "/w/recorded/", branch: "feat/a", threads: [builder] },
      expected: { path: "/w/recorded", found: false },
    },
    {
      name: "only a branch git has checked out",
      ticket: { branch: "feat/a" },
      expected: found("/w/branch"),
    },
    {
      name: "a branch and a builder in another worktree",
      ticket: { branch: "feat/a", threads: [builder] },
      expected: found("/w/branch"),
    },
    {
      name: "only a builder thread with a worktree",
      ticket: { threads: [builder] },
      expected: found("/w/built"),
    },
    {
      name: "two builder rounds",
      ticket: { threads: [builder, { threadId: "builder-2", role: "task" }] },
      expected: found("/w/rebuilt"),
    },
    {
      name: "a reviewer that shares the orchestrator's worktree",
      ticket: { threads: [{ threadId: "reviewer", role: "reviewer" }] },
      expected: null,
    },
    {
      name: "a builder whose worktree git no longer lists",
      ticket: { branch: "feat/gone", threads: [{ threadId: "removed", role: "task" }] },
      expected: null,
    },
    { name: "no branch and no threads", ticket: {}, expected: null },
  ])("Given $name, then it picks the expected worktree or none", ({ ticket, expected }) => {
    expect(ticketWorktree(ticket, threads, onDisk)).toEqual(expected);
  });

  it("Given git's list is not read yet, then an unrecorded ticket has no answer", () => {
    expect(ticketWorktree({ branch: "feat/a" }, threads, null)).toBeUndefined();
  });
});
