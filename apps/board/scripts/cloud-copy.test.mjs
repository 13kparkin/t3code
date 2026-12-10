import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";

import { copyRun, MAX_FILE_BYTES } from "./cloud-copy.mjs";

const BRANCH = "run/acme-app/acme/T-1/T-1-task-1";
const MB = 1024 * 1024;

/** A lab repo with one run branch holding `files`, and an empty board folder. */
function lab(files, links = {}) {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "cloud-copy-test-"));
  const bare = NodePath.join(root, "lab.git");
  const work = NodePath.join(root, "work");
  const git = (...args) =>
    NodeChildProcess.execFileSync("git", ["-C", work, ...args], { stdio: "pipe" });
  NodeChildProcess.execFileSync("git", ["init", "--bare", "-q", bare]);
  NodeFS.mkdirSync(work);
  git("init", "-q");
  git("checkout", "-q", "--orphan", BRANCH);
  for (const [path, content] of Object.entries(files)) {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(work, path)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(work, path), content);
  }
  for (const [path, target] of Object.entries(links)) {
    NodeFS.symlinkSync(target, NodePath.join(work, path));
  }
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "run");
  git("push", "-q", bare, `HEAD:refs/heads/${BRANCH}`);
  const board = NodePath.join(root, "board");
  NodeFS.mkdirSync(board);
  return { root, bare, board };
}

NodeTest.test(
  "Given a finished run, when copied, then its run files land under cloud/<run id> and its evidence beside the ticket's own",
  () => {
    const { root, bare, board } = lab({
      "brief.md": "asked",
      "progress.md": "- step 1\n",
      "report.md": "done",
      "files/tests.txt": "ok",
      "files/shots/a.png": "png",
    });
    try {
      const result = copyRun(board, bare, BRANCH);
      NodeAssert.equal(result.report, true);
      NodeAssert.deepEqual(result.skipped, []);
      const read = (path) =>
        NodeFS.readFileSync(NodePath.join(board, "artifacts/T-1", path), "utf8");
      NodeAssert.deepEqual(
        ["cloud/T-1-task-1/brief.md", "cloud/T-1-task-1/report.md", "tests.txt", "shots/a.png"].map(
          read,
        ),
        ["asked", "done", "ok", "png"],
      );
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  },
);

NodeTest.test(
  "Given a run that has not reported, a symlink, a stray file and a file over 2 MB, when copied, then only the safe files land and each other one says why",
  () => {
    const { root, bare, board } = lab(
      {
        "brief.md": "asked",
        "notes.txt": "stray",
        "files/big.bin": Buffer.alloc(MAX_FILE_BYTES + 1),
      },
      { "files/passwd": "/etc/passwd" },
    );
    try {
      const result = copyRun(board, bare, BRANCH);
      NodeAssert.equal(result.report, false);
      NodeAssert.deepEqual(result.copied, ["cloud/T-1-task-1/brief.md"]);
      NodeAssert.deepEqual(
        result.skipped.map((entry) => `${entry.path}: ${entry.why}`).toSorted(),
        [
          "files/big.bin: over 2 MB",
          "files/passwd: a symlink",
          "notes.txt: outside brief.md, role.md, progress.md, report.md and files/",
        ],
      );
      NodeAssert.equal(NodeFS.existsSync(NodePath.join(board, "artifacts/T-1/passwd")), false);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  },
);

NodeTest.test(
  "Given a run over 10 MB, when copied, then its report still lands and the evidence past the limit is skipped",
  () => {
    const big = Buffer.alloc(Math.floor(1.9 * MB));
    const { root, bare, board } = lab({
      "files/a.bin": big,
      "files/b.bin": big,
      "files/c.bin": big,
      "files/d.bin": big,
      "files/e.bin": big,
      "files/f.bin": big,
      "report.md": "done",
    });
    try {
      const result = copyRun(board, bare, BRANCH);
      NodeAssert.equal(result.report, true);
      NodeAssert.deepEqual(result.skipped, [{ path: "files/f.bin", why: "the run is over 10 MB" }]);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  },
);

NodeTest.test("Given a branch outside the run layout, when copied, then it refuses", () => {
  NodeAssert.throws(() => copyRun("/tmp", "/tmp/none", "main"), /not a run branch/);
});
