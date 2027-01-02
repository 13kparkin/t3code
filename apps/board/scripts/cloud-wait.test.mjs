import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";

import { parseLsRemote, waitForBranches } from "./cloud-wait.mjs";

const git = (cwd, args) =>
  NodeChildProcess.execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();

function makeTempRepos() {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "cloud-wait-test-"));
  const remote = NodePath.join(root, "remote.git");
  const work = NodePath.join(root, "work");
  NodeFS.mkdirSync(remote);
  NodeFS.mkdirSync(work);
  git(remote, ["init", "--bare", "-q"]);
  git(work, ["init", "-q"]);
  git(work, ["checkout", "-b", "run/owner-repo/board/T-1/T-1-task-1"]);
  NodeFS.writeFileSync(NodePath.join(work, "progress.md"), "step 1\n");
  git(work, ["add", "."]);
  git(work, ["commit", "-m", "init", "-q"]);
  git(work, ["push", remote, "HEAD:refs/heads/run/owner-repo/board/T-1/T-1-task-1", "-q"]);
  return {
    root,
    remote,
    work,
    cleanup: () => NodeFS.rmSync(root, { recursive: true, force: true }),
  };
}

NodeTest.test("parseLsRemote extracts branch names and SHAs", () => {
  const heads = parseLsRemote(
    "aaa111\trefs/heads/run/a/b/T-1/r1\nbbb222\trefs/tags/v1\nccc333\trefs/heads/run/a/b/T-1/r2\n",
  );
  NodeAssert.deepEqual(heads, {
    "run/a/b/T-1/r1": "aaa111",
    "run/a/b/T-1/r2": "ccc333",
  });
});

NodeTest.test("waitForBranches exits early when a watched branch moves", async () => {
  const { remote, work, cleanup } = makeTempRepos();
  const branch = "run/owner-repo/board/T-1/T-1-task-1";
  try {
    setTimeout(() => {
      NodeFS.writeFileSync(NodePath.join(work, "progress.md"), "step 2\n");
      git(work, ["add", "."]);
      git(work, ["commit", "-m", "progress", "-q"]);
      git(work, ["push", remote, `HEAD:refs/heads/${branch}`, "-q"]);
    }, 120);

    const result = await waitForBranches({
      repo: remote,
      branches: [branch],
      intervalSec: 0.05,
      timeoutSec: 5,
    });
    NodeAssert.equal(result.reason, "moved");
    NodeAssert.deepEqual(result.moved, [branch]);
    NodeAssert.match(result.heads[branch] ?? "", /^[0-9a-f]{40}$/);
  } finally {
    cleanup();
  }
});

NodeTest.test("waitForBranches exits with timeout when no branch moves", async () => {
  const { remote, cleanup } = makeTempRepos();
  const branch = "run/owner-repo/board/T-1/T-1-task-1";
  try {
    const result = await waitForBranches({
      repo: remote,
      branches: [branch],
      intervalSec: 0.05,
      timeoutSec: 0.15,
    });
    NodeAssert.equal(result.reason, "timeout");
    NodeAssert.deepEqual(result.moved, []);
  } finally {
    cleanup();
  }
});

NodeTest.test("waitForBranches rejects unsafe branch names", async () => {
  await NodeAssert.rejects(
    () => waitForBranches({ repo: "/tmp/x", branches: ["--upload-pack=evil"], timeoutSec: 0.1 }),
    /unsafe branch name/,
  );
});
