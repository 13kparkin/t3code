import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeURL from "node:url";

import {
  changedRanges,
  DEFERRED_EXIT,
  editedAcceptance,
  emulatorUp,
  parseConfig,
  parseLcov,
  parseLizard,
  scoreFunctions,
  takeLock,
} from "./quality.mjs";

const SCRIPT = NodePath.join(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "quality.mjs",
);
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

const tempDir = (t) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "board-quality-"));
  t.after(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

NodeTest.test(
  "Given a -U0 diff, When it is read, Then each file has HEAD's added line ranges and deletions add none",
  () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -3 +3 @@ x",
      "@@ -10,2 +11,4 @@ y",
      "@@ -20,3 +24,0 @@ z",
      "diff --git a/src/new.ts b/src/new.ts",
      "--- /dev/null",
      "+++ b/src/new.ts",
      "@@ -0,0 +1,7 @@",
    ].join("\n");
    NodeAssert.deepEqual(
      changedRanges(diff),
      new Map([
        [
          "src/a.ts",
          [
            [3, 3],
            [11, 14],
          ],
        ],
        ["src/new.ts", [[1, 7]]],
      ]),
    );
  },
);

NodeTest.test(
  "Given lizard CSV, LCOV and changed ranges, When functions are scored, Then only changed functions count, a file LCOV lacks is 0, and a function with no lines is left out",
  () => {
    const root = "/repo";
    const csv = [
      "NLOC,CCN,token,PARAM,length,location,file,function,long_name,start,end",
      '9,4,60,2,10,"parse@10-19@src/a.ts","src/a.ts","parse","parse( text , root )",10,19',
      '3,1,10,0,3,"idle@30-32@src/a.ts","src/a.ts","idle","idle( )",30,32',
      '5,2,20,0,5,"types@40-44@src/a.ts","src/a.ts","types","types( )",40,44',
      '6,7,30,1,6,"route@1-6@src/b.ts","src/b.ts","route","route( x )",1,6',
    ].join("\n");
    const lcov = [
      "SF:/repo/src/a.ts",
      "DA:11,1",
      "DA:12,0",
      "DA:13,3",
      "DA:15,0",
      "DA:31,1",
      "end_of_record",
    ].join("\n");
    const ranges = new Map([
      [
        "src/a.ts",
        [
          [12, 12],
          [40, 41],
        ],
      ],
      ["src/b.ts", [[2, 2]]],
    ]);
    NodeAssert.deepEqual(scoreFunctions(parseLizard(csv, root), ranges, parseLcov(lcov, root)), [
      { path: "src/a.ts", name: "parse", cc: 4, start: 10, end: 19, cov: 0.5 },
      { path: "src/b.ts", name: "route", cc: 7, start: 1, end: 6, cov: 0 },
    ]);
  },
);

NodeTest.test(
  "Given quality.md text, When it is read, Then each key with a value is kept and an empty one is left out",
  () => {
    const config = parseConfig(
      "# Quality\nTests: **/*.test.ts, scripts/*.test.mjs\nMutation:\nAcceptance folder: apps/board/acceptance\n",
    );
    NodeAssert.equal(config.get("Tests"), "**/*.test.ts, scripts/*.test.mjs");
    NodeAssert.equal(config.get("Acceptance folder"), "apps/board/acceptance");
    NodeAssert.equal(config.has("Mutation"), false);
  },
);

NodeTest.test(
  "Given commits touching the acceptance folder, When they are judged, Then only the ticket's own test(acceptance) commits on its own files pass",
  () => {
    const log = [
      "\0a1 test(acceptance): T-9\n\nA\tacc/T-9-ac1.test.ts\nM\tacc/T-9-ac2.test.ts\n",
      "\0b2 test(acceptance): T-9\n\nM\tacc/T-4-ac1.test.ts\n",
      "\0c3 fix(board): loosen a check\n\nM\tacc/T-9-ac1.test.ts\n",
    ].join("");
    NodeAssert.deepEqual(editedAcceptance(log, "T-9"), [
      "b2 test(acceptance): T-9",
      "c3 fix(board): loosen a check",
    ]);
  },
);

NodeTest.test(
  "Given adb and /proc, When the emulator guard reads them, Then a booted device or an emulator process holds the run and an empty machine does not",
  (t) => {
    const proc = tempDir(t);
    NodeFS.mkdirSync(NodePath.join(proc, "41"));
    NodeFS.writeFileSync(NodePath.join(proc, "41", "comm"), "node\n");
    const asked = [];
    const devices = (adb) => {
      asked.push(adb);
      return {
        stdout:
          adb === "adb"
            ? "List of devices attached\nemulator-5554\tdevice\n"
            : "List of devices attached\n\n",
      };
    };
    NodeAssert.equal(emulatorUp(devices, proc), null);
    NodeAssert.deepEqual(asked, ["adb.exe"]);
    NodeFS.mkdirSync(NodePath.join(proc, "net"));
    NodeFS.writeFileSync(
      NodePath.join(proc, "net", "tcp"),
      "  sl  local_address rem_address   st\n   0: 0100007F:13AD 00000000:0000 0A 00000000:00000000\n",
    );
    NodeAssert.equal(emulatorUp(devices, proc), "adb lists emulator-5554");
    const noDevices = () => ({ stdout: "List of devices attached\n\n" });
    NodeFS.mkdirSync(NodePath.join(proc, "77"));
    NodeFS.writeFileSync(NodePath.join(proc, "77", "comm"), "qemu-system-x86\n");
    NodeAssert.equal(emulatorUp(noDevices, proc), "qemu-system-x86 is running (pid 77)");
  },
);

NodeTest.test(
  "Given the heavy-job lock, When a live run holds it, Then the next run waits, and a dead holder's lock or one from another boot is replaced",
  (t) => {
    const lock = NodePath.join(tempDir(t), "heavy.lock");
    const release = takeLock(lock, "boot-a");
    NodeAssert.notEqual(release, null);
    NodeAssert.equal(takeLock(lock, "boot-a"), null);
    const afterReboot = takeLock(lock, "boot-b");
    NodeAssert.notEqual(afterReboot, null);
    afterReboot();
    const dead = NodeChildProcess.spawnSync(
      process.execPath,
      ["-e", "process.stdout.write(String(process.pid))"],
      { encoding: "utf8" },
    ).stdout;
    NodeFS.writeFileSync(lock, `${dead} boot-a`);
    const again = takeLock(lock, "boot-a");
    NodeAssert.notEqual(again, null);
    NodeAssert.equal(NodeFS.readFileSync(lock, "utf8"), `${process.pid} boot-a`);
    again();
  },
);

const CSV = '9,12,60,1,10,"route@1-9@src/a.ts","src/a.ts","route","route( x )",1,9';
const REPORT = JSON.stringify({
  files: {
    "src/a.ts": {
      mutants: [
        {
          status: "Survived",
          location: { start: { line: 2 } },
          mutatorName: "ArrowFunction",
          replacement: "() => undefined",
        },
        {
          status: "Killed",
          location: { start: { line: 2 } },
          mutatorName: "BlockStatement",
          replacement: "{}",
        },
        {
          status: "Survived",
          location: { start: { line: 20 } },
          mutatorName: "StringLiteral",
          replacement: '""',
        },
        {
          status: "NoCoverage",
          location: { start: { line: 3 } },
          mutatorName: "BooleanLiteral",
          replacement: "false",
        },
      ],
    },
  },
});

/** A repo with one commit that adds `route` and its test, a board folder holding the runner and `quality.md`, and one run. */
function runOnBranch(t, mutation, checks, heldLock = false, before = () => {}) {
  const temp = tempDir(t);
  const repo = NodePath.join(temp, "repo");
  const board = NodePath.join(temp, "board");
  const evidence = NodePath.join(board, "artifacts", "T-9");
  NodeFS.mkdirSync(NodePath.join(board, "bin"), { recursive: true });
  NodeFS.copyFileSync(SCRIPT, NodePath.join(board, "bin", "quality.mjs"));
  NodeFS.writeFileSync(
    NodePath.join(board, "quality.md"),
    [
      "Tests: **/*.test.ts",
      `Complexity: node -e 'process.stdout.write(process.env.QUALITY_FILES.split(" ").includes("src/a.ts") ? ${JSON.stringify(CSV)} : "")'`,
      `Coverage: node -e 'require("fs").writeFileSync(process.env.QUALITY_OUT + "/lcov.info", "SF:src/a.ts\\nDA:2,1\\nDA:3,0\\n")'`,
      `Mutation: ${mutation}`,
      "Acceptance folder: acc",
      "Acceptance: node -e 'process.exit(3)'",
    ].join("\n"),
  );
  const git = (...args) =>
    NodeChildProcess.execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
      cwd: repo,
      env: ENV,
      encoding: "utf8",
    }).trim();
  NodeFS.mkdirSync(NodePath.join(repo, "src"), { recursive: true });
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "start");
  NodeFS.writeFileSync(
    NodePath.join(repo, "src", "a.ts"),
    "export function route(x) {\n  return x;\n}\n",
  );
  NodeFS.writeFileSync(NodePath.join(repo, "src", "a.test.ts"), "test\n");
  NodeFS.writeFileSync(NodePath.join(repo, "run.sh"), "#!/bin/sh\n", { mode: 0o755 });
  git("add", ".");
  git("commit", "-q", "-m", "feat: route");
  // Stub adb so only /proc, which a test cannot clear, can still hold the run.
  const bin = NodePath.join(temp, "bin");
  NodeFS.mkdirSync(bin);
  for (const adb of ["adb", "adb.exe"]) {
    NodeFS.writeFileSync(NodePath.join(bin, adb), "#!/bin/sh\necho 'List of devices attached'\n", {
      mode: 0o755,
    });
  }
  if (heldLock) {
    NodeFS.mkdirSync(NodePath.join(temp, ".agent-board"));
    const boot = NodeFS.existsSync("/proc/sys/kernel/random/boot_id")
      ? NodeFS.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim()
      : "";
    NodeFS.writeFileSync(
      NodePath.join(temp, ".agent-board", "heavy.lock"),
      `${process.pid} ${boot}`,
    );
  }
  const cwd = NodePath.join(repo, before(repo, git) ?? "");
  const holder = emulatorUp(() => ({ stdout: "" }));
  const result = NodeChildProcess.spawnSync(
    process.execPath,
    [
      NodePath.join(board, "bin", "quality.mjs"),
      "T-9",
      evidence,
      "--base",
      "HEAD~1",
      "--checks",
      checks,
    ],
    {
      cwd,
      env: { ...ENV, HOME: temp, PATH: `${bin}:${process.env.PATH}` },
      encoding: "utf8",
    },
  );
  const text = NodeFS.existsSync(NodePath.join(evidence, "quality.txt"))
    ? NodeFS.readFileSync(NodePath.join(evidence, "quality.txt"), "utf8")
    : "";
  const log = NodeFS.existsSync(NodePath.join(evidence, "quality.log"))
    ? NodeFS.readFileSync(NodePath.join(evidence, "quality.log"), "utf8")
    : "";
  return { temp, git, holder, result, text, lines: text.split("\n"), log };
}

const exitLines = (lines) => lines.filter((line) => /-exit=/.test(line));

NodeTest.test(
  "Given a board folder and a branch, When the runner runs, Then quality.txt holds HEAD, the checks, each changed function, each survivor inside it and each step's exit",
  (t) => {
    const writeReport = `node -e 'if (process.env.QUALITY_RANGES === "src/a.ts:1-9") require("fs").writeFileSync(process.env.QUALITY_OUT + "/mutation.json", ${JSON.stringify(REPORT)})'`;
    const { temp, git, holder, result, text, lines } = runOnBranch(
      t,
      writeReport,
      "crap,mutation,acceptance",
    );
    if (holder !== null) {
      NodeAssert.equal(result.status, DEFERRED_EXIT);
      NodeAssert.equal(
        text,
        `${git("rev-parse", "HEAD")}\ndeferred: an emulator is up: ${holder}\n`,
      );
      return;
    }
    NodeAssert.equal(result.status, 1, result.stderr);
    NodeAssert.deepEqual(lines.slice(0, 6), [
      git("rev-parse", "HEAD"),
      `Base: ${git("rev-parse", "HEAD~1")}`,
      "Checks: crap mutation acceptance",
      "fn src/a.ts:1-9 route cc=12 cov=0.50",
      "mutant Survived src/a.ts:2 ArrowFunction () => undefined",
      "mutant NoCoverage src/a.ts:3 BooleanLiteral false",
    ]);
    NodeAssert.deepEqual(exitLines(lines), [
      "complexity-exit=0",
      "coverage-exit=0",
      "mutation-exit=0",
      "acceptance-exit=3",
    ]);
    NodeAssert.equal(NodeFS.existsSync(NodePath.join(temp, ".agent-board", "heavy.lock")), false);
  },
);

NodeTest.test(
  "Given a mutation command that leaves a mutant and a dropped +x behind, When the runner runs, Then it restores both and runs the later steps",
  (t) => {
    const { holder, lines, log, git } = runOnBranch(
      t,
      `node -e 'require("fs").writeFileSync("src/a.ts", "mutant")' && chmod -x run.sh`,
      "crap,mutation,acceptance",
    );
    if (holder !== null) return t.skip(`an emulator holds heavy runs: ${holder}`);
    NodeAssert.deepEqual(exitLines(lines), [
      "complexity-exit=0",
      "coverage-exit=0",
      "mutation-exit=0",
      "acceptance-exit=3",
    ]);
    NodeAssert.equal(git("status", "--porcelain"), "");
    NodeAssert.match(log, /restored .*src\/a\.ts/);
  },
);

NodeTest.test(
  "Given a killed mutation step left its mutant, staged, and its marker, When the next run starts, Then it restores the file from HEAD and runs; given edits with no marker, Then it refuses without telling anyone to commit",
  (t) => {
    const killed = runOnBranch(t, "true", "crap", false, (repo, git) => {
      NodeFS.writeFileSync(
        NodePath.join(repo, git("rev-parse", "--git-path", "quality-mutant")),
        `${git("rev-parse", "HEAD")}\nsrc/a.ts\n`,
      );
      NodeFS.writeFileSync(NodePath.join(repo, "src", "a.ts"), "instrumented by a killed run\n");
      // A builder's `git add -A` after the kill stages the mutant.
      git("add", "-A");
    });
    if (killed.holder !== null) return t.skip(`an emulator holds heavy runs: ${killed.holder}`);
    NodeAssert.equal(killed.git("status", "--porcelain"), "");
    NodeAssert.deepEqual(exitLines(killed.lines), ["complexity-exit=0", "coverage-exit=0"]);

    const own = runOnBranch(t, "true", "crap", false, (repo) => {
      NodeFS.writeFileSync(NodePath.join(repo, "src", "a.ts"), "the builder's own edit\n");
    });
    NodeAssert.equal(own.result.status, 1);
    NodeAssert.doesNotMatch(own.result.stderr, /Commit your changes first/);
  },
);

NodeTest.test(
  "Given the builder edited a file a killed run had planted, When the next run restores it, Then the edit is saved in a named stash, not lost",
  (t) => {
    const run = runOnBranch(t, "true", "crap", false, (repo, git) => {
      NodeFS.writeFileSync(
        NodePath.join(repo, git("rev-parse", "--git-path", "quality-mutant")),
        `${git("rev-parse", "HEAD")}\nsrc/a.ts\n`,
      );
      NodeFS.writeFileSync(NodePath.join(repo, "src", "a.ts"), "the builder's fix\n");
      git("add", "-A");
    });
    if (run.holder !== null) return t.skip(`an emulator holds heavy runs: ${run.holder}`);
    NodeAssert.equal(run.git("status", "--porcelain"), "");
    const stash = run.git("rev-parse", "--short", "refs/stash");
    NodeAssert.match(run.result.stdout, new RegExp(`git checkout ${stash}\\S* -- src/a\\.ts`));
    NodeAssert.match(run.git("show", `${stash}:src/a.ts`), /the builder's fix/);
  },
);

NodeTest.test(
  "Given a killed run's mutant is staged but its working file is back at HEAD, When the next run starts, Then the staged mutant is stashed and the marker cleared, never left in the index",
  (t) => {
    const run = runOnBranch(t, "true", "crap", false, (repo, git) => {
      NodeFS.writeFileSync(
        NodePath.join(repo, git("rev-parse", "--git-path", "quality-mutant")),
        `${git("rev-parse", "HEAD")}\nsrc/a.ts\n`,
      );
      const file = NodePath.join(repo, "src", "a.ts");
      const original = NodeFS.readFileSync(file, "utf8");
      NodeFS.writeFileSync(file, "the staged mutant\n");
      git("add", "src/a.ts");
      NodeFS.writeFileSync(file, original);
    });
    if (run.holder !== null) return t.skip(`an emulator holds heavy runs: ${run.holder}`);
    NodeAssert.equal(run.result.status, 0, run.text);
    NodeAssert.equal(run.git("status", "--porcelain"), "");
    NodeAssert.match(run.git("show", "refs/stash^2:src/a.ts"), /the staged mutant/);
    const repo = NodePath.join(run.temp, "repo");
    NodeAssert.equal(
      NodeFS.existsSync(NodePath.join(repo, run.git("rev-parse", "--git-path", "quality-mutant"))),
      false,
    );
  },
);

NodeTest.test(
  "Given a killed run's mutant and marker, When the next run starts from a subdirectory, Then it still restores the file and runs",
  (t) => {
    const run = runOnBranch(t, "true", "crap", false, (repo, git) => {
      NodeFS.writeFileSync(
        NodePath.join(repo, git("rev-parse", "--git-path", "quality-mutant")),
        `${git("rev-parse", "HEAD")}\nsrc/a.ts\n`,
      );
      NodeFS.writeFileSync(NodePath.join(repo, "src", "a.ts"), "the killed run's mutant\n");
      return "src";
    });
    if (run.holder !== null) return t.skip(`an emulator holds heavy runs: ${run.holder}`);
    NodeAssert.equal(run.result.status, 0, run.text);
    NodeAssert.equal(run.git("status", "--porcelain"), "");
    NodeAssert.match(run.git("show", "refs/stash:src/a.ts"), /the killed run's mutant/);
  },
);

NodeTest.test(
  "Given a killed run's marker and a damaged index, When the next run starts, Then git status failing counts as a change, so it keeps the marker and refuses",
  (t) => {
    const run = runOnBranch(t, "true", "crap", false, (repo, git) => {
      NodeFS.writeFileSync(
        NodePath.join(repo, git("rev-parse", "--git-path", "quality-mutant")),
        `${git("rev-parse", "HEAD")}\nsrc/a.ts\n`,
      );
      NodeFS.writeFileSync(NodePath.join(repo, git("rev-parse", "--git-path", "index")), "damaged");
    });
    if (run.holder !== null) return t.skip(`an emulator holds heavy runs: ${run.holder}`);
    NodeAssert.equal(run.result.status, 1);
    NodeAssert.match(run.text, /deferred: .*src\/a\.ts/);
    const repo = NodePath.join(run.temp, "repo");
    NodeAssert.equal(
      NodeFS.existsSync(NodePath.join(repo, run.git("rev-parse", "--git-path", "quality-mutant"))),
      true,
    );
  },
);

NodeTest.test(
  "Given a marker naming a file the restore cannot put back, When the next run starts, Then it keeps the marker and refuses instead of reporting it restored",
  (t) => {
    const run = runOnBranch(t, "true", "crap", false, (repo, git) => {
      NodeFS.writeFileSync(
        NodePath.join(repo, git("rev-parse", "--git-path", "quality-mutant")),
        `${git("rev-parse", "HEAD")}\nsrc/missing.ts\n`,
      );
    });
    if (run.holder !== null) return t.skip(`an emulator holds heavy runs: ${run.holder}`);
    NodeAssert.equal(run.result.status, 1);
    NodeAssert.match(run.text, /deferred: .*src\/missing\.ts/);
    const repo = NodePath.join(run.temp, "repo");
    NodeAssert.equal(
      NodeFS.existsSync(NodePath.join(repo, run.git("rev-parse", "--git-path", "quality-mutant"))),
      true,
    );
  },
);

NodeTest.test(
  "Given another live run holds the heavy-job lock and has a mutant planted, When the runner starts, Then it writes deferred, exits 75, and leaves that run's marker and mutant alone",
  (t) => {
    const { git, result, text, temp } = runOnBranch(t, "true", "crap", true, (repo, git) => {
      NodeFS.writeFileSync(
        NodePath.join(repo, git("rev-parse", "--git-path", "quality-mutant")),
        `${git("rev-parse", "HEAD")}\nsrc/a.ts\n`,
      );
      NodeFS.writeFileSync(NodePath.join(repo, "src", "a.ts"), "the live run's mutant\n");
    });
    NodeAssert.equal(result.status, DEFERRED_EXIT);
    NodeAssert.ok(text.startsWith(`${git("rev-parse", "HEAD")}\ndeferred: `), text);
    const repo = NodePath.join(temp, "repo");
    NodeAssert.equal(
      NodeFS.existsSync(NodePath.join(repo, git("rev-parse", "--git-path", "quality-mutant"))),
      true,
    );
    NodeAssert.equal(
      NodeFS.readFileSync(NodePath.join(repo, "src", "a.ts"), "utf8"),
      "the live run's mutant\n",
    );
  },
);
