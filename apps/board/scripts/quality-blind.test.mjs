import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeURL from "node:url";

import { blindBlocker } from "./quality-blind.mjs";
import { emulatorUp } from "./quality.mjs";

const HERE = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const HOOK = { id: "board-rules@agent-board", scope: "user", enabled: true, version: "0.2.0" };

NodeTest.test(
  "Given each provider and board-rules install, When the blind lane checks its hook, Then only Claude with board-rules 0.2.0 or newer may run",
  () => {
    NodeAssert.equal(blindBlocker("claude", [HOOK]), null);
    NodeAssert.equal(blindBlocker("claude", [{ ...HOOK, version: "0.10.0" }]), null);
    NodeAssert.match(blindBlocker("codex", [HOOK]), /runs on codex/);
    NodeAssert.match(blindBlocker("claude", []), /not installed and enabled/);
    NodeAssert.match(
      blindBlocker("claude", [{ ...HOOK, enabled: false }]),
      /not installed and enabled/,
    );
    NodeAssert.match(blindBlocker("claude", [{ ...HOOK, version: "0.1.0" }]), /0\.1\.0 predates/);
  },
);

NodeTest.test(
  "Given a branch and planted bugs, When the lane prepares and runs, Then the copy holds no test, each bug is caught, survived or invalid, and a killed run's mutant is restored first",
  (t) => {
    const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "board-blind-"));
    t.after(() => NodeFS.rmSync(temp, { recursive: true, force: true }));
    const repo = NodePath.join(temp, "repo");
    const board = NodePath.join(temp, "board");
    const evidence = NodePath.join(board, "artifacts", "T-9");
    const bin = NodePath.join(temp, "bin");
    NodeFS.mkdirSync(NodePath.join(board, "bin"), { recursive: true });
    for (const file of ["quality.mjs", "quality-blind.mjs"]) {
      NodeFS.copyFileSync(NodePath.join(HERE, file), NodePath.join(board, "bin", file));
    }
    // A test that fails only when `route` stops doubling.
    NodeFS.writeFileSync(
      NodePath.join(board, "quality.md"),
      "Tests: **/*.test.js\nTest: node -e 'process.exit(require(\"./src/a.js\").route(3) === 6 ? 0 : 1)'\n",
    );
    NodeFS.mkdirSync(bin);
    NodeFS.writeFileSync(
      NodePath.join(bin, "claude"),
      `#!/bin/sh\necho '${JSON.stringify([HOOK])}'\n`,
      { mode: 0o755 },
    );
    for (const adb of ["adb", "adb.exe"]) {
      NodeFS.writeFileSync(
        NodePath.join(bin, adb),
        "#!/bin/sh\necho 'List of devices attached'\n",
        { mode: 0o755 },
      );
    }
    const env = { ...ENV, HOME: temp, PATH: `${bin}:${process.env.PATH}` };
    const git = (...args) =>
      NodeChildProcess.execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
        cwd: repo,
        env,
        encoding: "utf8",
      }).trim();
    const source = "exports.route = (x) => x * 2;\nexports.label = () => 'route';\n";
    NodeFS.mkdirSync(NodePath.join(repo, "src"), { recursive: true });
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "start");
    NodeFS.writeFileSync(NodePath.join(repo, "src", "a.js"), source);
    NodeFS.writeFileSync(NodePath.join(repo, "src", "a.test.js"), "secret test\n");
    git("add", ".");
    git("commit", "-q", "-m", "feat: route");
    const blindScript = NodePath.join(board, "bin", "quality-blind.mjs");
    const run = (...args) =>
      NodeChildProcess.spawnSync(process.execPath, [blindScript, ...args], {
        cwd: repo,
        env,
        encoding: "utf8",
      });

    NodeAssert.equal(
      run("prepare", "T-9", evidence, "--base", "HEAD~1", "--provider", "claude").status,
      0,
    );
    const blind = NodePath.join(evidence, "blind");
    NodeAssert.deepEqual(NodeFS.readdirSync(NodePath.join(blind, "src", "src")), ["a.js"]);

    // The board-rules hook writes this on the agent's first allowed call.
    NodeFS.writeFileSync(NodePath.join(blind, ".guarded"), "");
    const plant = (name, text, observable) => {
      NodeFS.mkdirSync(NodePath.join(blind, "mutants", name, "src"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(blind, "mutants", name, "src", "a.js"), text);
      if (observable !== null)
        NodeFS.writeFileSync(
          NodePath.join(blind, "mutants", `${name}.md`),
          `Observable: ${observable}\n`,
        );
    };
    plant("01", source.replace("x * 2", "x + 2"), "route(3) returns 5, not 6");
    plant("02", source.replace("'route'", "'rout'"), "the label reads rout");
    plant("03", source.replace("x * 2", "x * 3"), null);
    // A run killed mid-mutant leaves the file mutated and its marker behind.
    NodeFS.writeFileSync(
      NodePath.join(repo, git("rev-parse", "--git-path", "quality-mutant")),
      "src/a.js",
    );
    NodeFS.writeFileSync(NodePath.join(repo, "src", "a.js"), "mutated by a killed run\n");
    const holder = emulatorUp(() => ({ stdout: "" }));

    const result = run("run", "T-9", evidence);
    const lines = NodeFS.readFileSync(NodePath.join(evidence, "blind.txt"), "utf8")
      .trim()
      .split("\n");
    if (holder !== null) {
      NodeAssert.match(lines[1], /^NOT RUN: deferred, an emulator is up/);
      return;
    }
    NodeAssert.equal(result.status, 0, result.stderr);
    NodeAssert.deepEqual(lines, [
      git("rev-parse", "HEAD"),
      "CAUGHT 01 src/a.js:1",
      "SURVIVED 02 src/a.js:2; Observable: the label reads rout",
      "INVALID 03 has no Observable: line in 03.md",
    ]);
    NodeAssert.equal(git("status", "--porcelain"), "");
    NodeAssert.equal(
      NodeFS.existsSync(NodePath.join(repo, git("rev-parse", "--git-path", "quality-mutant"))),
      false,
    );
  },
);
