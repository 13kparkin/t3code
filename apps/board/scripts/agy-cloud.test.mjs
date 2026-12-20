import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeURL from "node:url";

const SCRIPT = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "agy-cloud.mjs",
);

const CONV = "11111111-2222-4333-8444-555555555555";
const LAB_BRANCH = "run/acme-app/acme/T-12/T-12-task-1";
const startArgs = (extra = {}) => {
  const args = ["start", "--project", extra.project ?? "acme/app", "--model", "gemini-4-neon"];
  if (extra.effort) args.push("--effort", extra.effort);
  args.push("--lab-repo", extra.labRepo ?? "13kparkin/agent-lab");
  args.push("--lab-branch", extra.labBranch ?? LAB_BRANCH);
  if (extra.timeout) args.push("--timeout", extra.timeout);
  return args;
};
const peekArgs = (w) => ["peek", "--project", "acme/app", "--conversation", CONV, "--wait", w];
const runWith = async (body, args) => {
  const stub = makeFakeAgy(body);
  try {
    return await stub.runAsync(args);
  } finally {
    stub.cleanup();
  }
};
const runPeek = (body, wait) => runWith(body, peekArgs(wait));
const listAgyTempDirs = () =>
  NodeFS.readdirSync(NodeOS.tmpdir()).filter((n) => n.startsWith("agy-cloud-"));

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    // Kernel closes a killed process's sockets before the parent reaps its zombie entry.
    const stat = NodeFS.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3) !== "Z";
  } catch {
    return false;
  }
}
function createChildSignal() {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "agy-sock-"));
  const socketPath = NodePath.join(dir, "child.sock");
  let [resolvePid, resolveClosed] = [() => {}, () => {}];
  const pidReady = new Promise((r) => (resolvePid = r));
  const childClosed = new Promise((r) => (resolveClosed = r));
  const server = NodeNet.createServer((socket) => {
    let data = "";
    socket.on("data", (chunk) => {
      data += chunk.toString("utf8");
      if (/^[0-9]+$/.test(data.trim())) resolvePid(Number(data.trim()));
    });
    socket.on("close", () => resolveClosed());
  });
  const listening = new Promise((resolve) => server.listen(socketPath, resolve));
  return {
    socketPath,
    listening,
    pidReady,
    childClosed,
    close() {
      server.close();
      NodeFS.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function makeFakeAgy(body, extraConst = "") {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "agy-stub-"));
  const binPath = NodePath.join(dir, "agy");
  const metaFile = NodePath.join(dir, "meta.json");
  const childPidFile = NodePath.join(dir, "child.pid");
  NodeFS.writeFileSync(
    binPath,
    `#!/usr/bin/env node
const fs = require("node:fs");
const cp = require("node:child_process");
const net = require("node:net");
const args = process.argv.slice(2);
const logArg = args.find((a) => a.startsWith("--log-file="));
const logFile = logArg ? logArg.slice("--log-file=".length) : null;
const META_FILE = ${JSON.stringify(metaFile)};
const CHILD_PID_FILE = ${JSON.stringify(childPidFile)};
${extraConst}
const append = (line) => { if (logFile) fs.appendFileSync(logFile, line + "\\n"); };
${body}
`,
    { mode: 0o755 },
  );
  return {
    dir,
    metaFile,
    childPidFile,
    env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ""}` },
    runAsync(args) {
      return new Promise((resolve) => {
        const child = NodeChildProcess.spawn(process.execPath, [SCRIPT, ...args], {
          env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ""}` },
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => (stdout += chunk.toString("utf8")));
        child.stderr.on("data", (chunk) => (stderr += chunk.toString("utf8")));
        child.on("close", (code, signal) => {
          resolve({
            status: code,
            signal,
            stdout,
            stderr,
            json: stdout.trim() ? JSON.parse(stdout) : null,
          });
        });
      });
    },
    readMeta() {
      return JSON.parse(NodeFS.readFileSync(metaFile, "utf8"));
    },
    cleanup() {
      if (NodeFS.existsSync(childPidFile)) {
        const pid = Number(NodeFS.readFileSync(childPidFile, "utf8").trim());
        if (pid > 0 && isAlive(pid)) {
          try {
            process.kill(pid, "SIGKILL");
          } catch {}
        }
      }
      NodeFS.rmSync(dir, { recursive: true, force: true });
    },
  };
}

NodeTest.test(
  "check verifies python3 pty and agy login without printing email or accepting Not signed in",
  async () => {
    const res = await runWith(
      `if (args[0] === "--version") { console.log("1.5.29"); process.exit(0); }
if (args[0] === "login") { console.log("Signed in as secret@example.com (Google OAuth)."); process.exit(0); }`,
      ["check"],
    );
    NodeAssert.equal(res.status, 0);
    NodeAssert.deepEqual(res.json, { ok: true, version: "1.5.29", signedIn: true });
    NodeAssert.equal(res.stdout.includes("secret@example.com"), false);
    const out = await runWith(
      `if (args[0] === "--version") { console.log("1.5.29"); process.exit(0); }
if (args[0] === "login") { console.log("Not signed in"); process.exit(0); }`,
      ["check"],
    );
    NodeAssert.equal(out.status, 1);
    NodeAssert.equal(out.json.code, "auth_required");
    NodeAssert.equal(out.json.signedIn, false);
  },
);

NodeTest.test(
  "start runs inside real PTY, omits --mode, ignores pre-keyring auth warning, settles on Cloud summaries, leaves 0 orphan child PIDs, and cleans 0o700 temp dir",
  { timeout: 15_000 },
  async () => {
    const beforeTemps = new Set(listAgyTempDirs());
    const signal = createChildSignal();
    await signal.listening;
    const stub = makeFakeAgy(
      `
const path = require("node:path");
const child = cp.spawn("node", ["-e", "const s = require('node:net').connect(process.argv[1], () => s.write(String(process.pid))); setInterval(() => {}, 1000);", SOCK_PATH], { stdio: "ignore" });
const settingsIdx = args.indexOf("--settings");
const settingsPath = settingsIdx !== -1 ? args[settingsIdx + 1] : null;
const cwd = fs.realpathSync(process.cwd());
fs.writeFileSync(CHILD_PID_FILE, String(child.pid));
fs.writeFileSync(META_FILE, JSON.stringify({
  args,
  cwd,
  cwdMode: fs.statSync(cwd).mode & 0o777,
  cwdEntries: fs.readdirSync(cwd),
  settingsMode: settingsPath ? fs.statSync(settingsPath).mode & 0o777 : null,
  settings: settingsPath ? JSON.parse(fs.readFileSync(settingsPath, "utf8")) : null,
  isatty: Boolean(process.stdout.isTTY),
  disableAutoUpdate: process.env.AGY_CLI_DISABLE_AUTO_UPDATE,
  term: process.env.TERM,
  tmpMode: logFile ? fs.statSync(path.dirname(path.dirname(logFile))).mode & 0o777 : null,
  logBase: logFile ? path.basename(path.dirname(logFile)) + "/" + path.basename(logFile) : null,
}));
append("You are not logged into Antigravity");
setTimeout(() => {
  append("keyringAuth: loaded token");
  append('Using cloud project "My Project" (id=aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee)');
  append("Created conversation ${CONV} (backend=BACKEND_TYPE_REMOTE_AICODE)");
  append("cloudproxy: starting on ACE uVM uvm_abc123");
}, 150);
setTimeout(() => {
  append("Cloud summaries: ready");
}, 300);
setInterval(() => {}, 1000);
`,
      `const SOCK_PATH = ${JSON.stringify(signal.socketPath)};`,
    );
    try {
      const res = await stub.runAsync(
        startArgs({ project: "My Project", effort: "high", timeout: "20" }),
      );
      NodeAssert.equal(res.status, 0);
      NodeAssert.deepEqual(res.json, {
        ok: true,
        driver: "antigravity",
        project: "My Project",
        projectId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        conversation: CONV,
        uvmId: "uvm_abc123",
      });
      const meta = stub.readMeta();
      NodeAssert.equal(meta.isatty, true);
      NodeAssert.equal(meta.disableAutoUpdate, "1");
      NodeAssert.equal(meta.term, "xterm-256color");
      NodeAssert.equal(meta.tmpMode, 0o700);
      NodeAssert.equal(meta.cwdMode, 0o700);
      NodeAssert.deepEqual(meta.cwdEntries, []);
      NodeAssert.equal(meta.settingsMode, 0o600);
      NodeAssert.deepEqual(meta.settings, { trustedWorkspaces: [meta.cwd] });
      NodeAssert.equal(meta.logBase, "log/run.log");
      NodeAssert.equal(
        meta.args.some((arg) => arg === "--mode" || arg.startsWith("--mode=")),
        false,
      );
      NodeAssert.equal(meta.args.includes("--project=My Project"), true);
      NodeAssert.equal(meta.args.includes("--model=gemini-4-neon"), true);
      NodeAssert.equal(meta.args.includes("--effort=high"), true);

      await signal.childClosed;
      const leakedTemps = listAgyTempDirs().filter((name) => !beforeTemps.has(name));
      NodeAssert.deepEqual(leakedTemps, []);
    } finally {
      signal.close();
      stub.cleanup();
    }
  },
);

NodeTest.test(
  "stdin-EOF watchdog kills agy process group when Node parent is hard-killed (SIGKILL)",
  { timeout: 15_000 },
  async () => {
    const signal = createChildSignal();
    await signal.listening;
    const stub = makeFakeAgy(
      `
const child = cp.spawn("node", ["-e", "const s = require('node:net').connect(process.argv[1], () => s.write(String(process.pid))); setInterval(() => {}, 1000);", SOCK_PATH], { stdio: "ignore" });
fs.writeFileSync(CHILD_PID_FILE, String(child.pid));
setInterval(() => {}, 1000);
`,
      `const SOCK_PATH = ${JSON.stringify(signal.socketPath)};`,
    );
    try {
      const parent = NodeChildProcess.spawn(
        process.execPath,
        [SCRIPT, ...startArgs({ timeout: "30" })],
        { env: stub.env, stdio: ["ignore", "pipe", "pipe"] },
      );
      const childPid = await signal.pidReady;
      NodeAssert.equal(isAlive(childPid), true);

      const parentClosed = new Promise((resolve) => parent.on("close", resolve));
      parent.kill("SIGKILL");
      await parentClosed;
      await signal.childClosed;
    } finally {
      signal.close();
      stub.cleanup();
    }
  },
);

NodeTest.test(
  "start fails fast on Project Not Found and INSUFFICIENT_G1_CREDITS_BALANCE and cleans temp dir",
  async () => {
    for (const [marker, expectedCode] of [
      ["Project Not Found", "project_not_found"],
      ["INSUFFICIENT_G1_CREDITS_BALANCE", "quota_exceeded"],
    ]) {
      const beforeTemps = new Set(listAgyTempDirs());
      const res = await runWith(
        `append(${JSON.stringify(marker)}); setInterval(() => {}, 1000);`,
        startArgs({ timeout: "15" }),
      );
      NodeAssert.equal(res.status, 1);
      NodeAssert.equal(res.json.ok, false);
      NodeAssert.equal(res.json.code, expectedCode);
      NodeAssert.deepEqual(
        listAgyTempDirs().filter((name) => !beforeTemps.has(name)),
        [],
      );
    }
  },
);

NodeTest.test(
  "start enforces 10s pre-keyring grace window before failing on unauthenticated warning",
  { timeout: 20_000 },
  async () => {
    const stub = makeFakeAgy(
      `
append("You are not logged into Antigravity");
setTimeout(() => fs.writeFileSync(META_FILE, JSON.stringify({ survivedGrace: true })), 9500);
setInterval(() => {}, 1000);
`,
    );
    try {
      const res = await stub.runAsync(startArgs({ timeout: "20" }));
      NodeAssert.equal(res.status, 1);
      NodeAssert.equal(res.json.code, "auth_required");
      NodeAssert.equal(
        stub.readMeta().survivedGrace,
        true,
        "failed before 10s pre-keyring grace window elapsed",
      );
    } finally {
      stub.cleanup();
    }
  },
);

NodeTest.test("start returns captured conversation UUID on provisioning_timeout", async () => {
  const res = await runWith(
    `append("Created conversation ${CONV} (backend=BACKEND_TYPE_REMOTE_AICODE)"); setInterval(() => {}, 1000);`,
    startArgs({ timeout: "1" }),
  );
  NodeAssert.equal(res.status, 1);
  NodeAssert.equal(res.json.code, "provisioning_timeout");
  NodeAssert.equal(res.json.conversation, CONV);
});

NodeTest.test(
  "peek strips ANSI escapes, detects state, tags untrusted, and handles not_found",
  async () => {
    const ok = await runPeek(
      `process.stdout.write("\\x1b[32mRUNNING\\x1b[0m step 2\\r\\n"); setInterval(() => {}, 1000);`,
      "1",
    );
    NodeAssert.equal(ok.status, 0);
    NodeAssert.equal(ok.json.ok, true);
    NodeAssert.equal(ok.json.conversation, CONV);
    NodeAssert.equal(ok.json.state, "running");
    NodeAssert.equal(ok.json.untrusted, true);
    NodeAssert.match(ok.json.summary, /RUNNING step 2/);
    NodeAssert.equal(ok.json.summary.includes("\x1b["), false);

    const untrusted = await runPeek(
      `process.stdout.write("RUNNING user said quota capacity Project Not Found\\r\\n"); setInterval(() => {}, 1000);`,
      "1",
    );
    NodeAssert.equal(untrusted.status, 0);
    NodeAssert.equal(untrusted.json.ok, true);
    NodeAssert.equal(untrusted.json.untrusted, true);
    NodeAssert.match(untrusted.json.summary, /quota capacity Project Not Found/);

    const ansiLog = await runPeek(
      `append("\\x1b[31mIDLE\\x1b[0m log fallback"); process.exit(0);`,
      "2",
    );
    NodeAssert.equal(ansiLog.status, 0);
    NodeAssert.equal(ansiLog.json.summary.includes("\x1b["), false);
    NodeAssert.match(ansiLog.json.summary, /IDLE log fallback/);

    const missing = await runPeek(
      `append("Remote agent conversation not found"); setInterval(() => {}, 1000);`,
      "5",
    );
    NodeAssert.equal(missing.status, 1);
    NodeAssert.equal(missing.json.code, "not_found");

    const screenNotFound = await runPeek(
      `process.stdout.write("RUNNING note: Remote agent conversation not found\\r\\n"); setInterval(() => {}, 1000);`,
      "1",
    );
    NodeAssert.equal(screenNotFound.status, 0);
    NodeAssert.equal(screenNotFound.json.state, "running");

    const noisyLog = await runPeek(
      `append("Ignoring IDLE update during startup"); append("Singleflight refresh failed: transient"); append("RUNNING step 3"); process.exit(0);`,
      "2",
    );
    NodeAssert.equal(noisyLog.status, 0);
    NodeAssert.equal(noisyLog.json.state, "running");

    const crash = await runPeek(`process.exit(17);`, "2");
    NodeAssert.equal(crash.status, 1);
    NodeAssert.equal(crash.json.code, "process_exited");
    NodeAssert.match(crash.json.message, /17/);

    const spinnerBanner = await runPeek(
      `process.stdout.write("Signed in as secret@example.com\\r⠋ Loading conversation...\\r⠙ Loading conversation...\\r\\n↑/↓ Navigate · enter Confirm\\r\\nRUNNING step 4\\r\\nRUNNING step 4\\r\\n"); setInterval(() => {}, 1000);`,
      "1",
    );
    NodeAssert.equal(spinnerBanner.status, 0);
    NodeAssert.equal(spinnerBanner.json.state, "running");
    NodeAssert.equal(spinnerBanner.json.summary, "RUNNING step 4");
    const peekMismatch = await runPeek(
      `append('Using cloud project "CLI Project (PC)" (id=93dee228-c034-428d-9322-da3affad5161)'); setInterval(() => {}, 1000);`,
      "2",
    );
    NodeAssert.equal(peekMismatch.status, 1);
    NodeAssert.equal(peekMismatch.json.code, "project_not_found");

    const warmupLog = await runPeek(
      `process.stdout.write("Signed in as secret@example.com\\r\\n⠋ Loading conversation...\\r\\n"); append("I1220 14:26:04.215965 765 server_cloud.go:534] Warming up the remote environment"); setInterval(() => {}, 1000);`,
      "1",
    );
    NodeAssert.equal(warmupLog.status, 0);
    NodeAssert.equal(warmupLog.json.state, "running");
    NodeAssert.equal(warmupLog.json.summary, "Warming up the remote environment");

    const csiGt = await runPeek(
      `process.stdout.write("\\x1b[>c\\x1b[>q\\x1b[>4m\\x1b[>4;2m\\x1b[>5uhello\\r\\n"); setInterval(() => {}, 1000);`,
      "1",
    );
    NodeAssert.equal(csiGt.status, 0);
    NodeAssert.equal(csiGt.json.summary, "hello");

    const untrustedPrompt = await runPeek(
      `process.stdout.write("Do you trust the contents of this project?\\r\\n"); setInterval(() => {}, 1000);`,
      "2",
    );
    NodeAssert.equal(untrustedPrompt.status, 1);
    NodeAssert.equal(untrustedPrompt.json.code, "workspace_untrusted");
  },
);

NodeTest.test(
  "start ignores normal quota startup logs, fails closed on fallback/mismatch/trust prompt, and accepts UUID match",
  async () => {
    const t429 = await runWith(
      `append("server_oauth.go:314] applyAuthResult: ok, authMethod=consumer, quotaProject=");
append("quota_manager.go:74] doRefreshQuota: starting reload");
append('Using cloud project "CLI Project (PC)" (id=93dee228-c034-428d-9322-da3affad5161)');
append("Created conversation ${CONV} (backend=BACKEND_TYPE_REMOTE_AICODE)");
append("cloudproxy: starting on ACE uVM uvm_t429");
setTimeout(() => append("Cloud summaries: ready"), 200);
setInterval(() => {}, 1000);`,
      startArgs({
        project: "93dee228-c034-428d-9322-da3affad5161",
        labBranch: "run/acme-app/board/T-429/T-429-task-1",
        timeout: "10",
      }),
    );
    NodeAssert.equal(t429.status, 0);
    NodeAssert.equal(t429.json.projectId, "93dee228-c034-428d-9322-da3affad5161");
    NodeAssert.equal(t429.json.conversation, CONV);

    for (const badLog of [
      `append('W1220 14:26:04.215822 764 server_cloud.go:583] Cloud project "13kparkin/t3code" not found, using the default project');`,
      `append('Using cloud project "CLI Project (PC)" (id=93dee228-c034-428d-9322-da3affad5161)');`,
      `append('Using cloud project "bad $(id)" (id=aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee)');`,
    ]) {
      const r = await runWith(
        `${badLog} setInterval(() => {}, 1000);`,
        startArgs({ project: "13kparkin/t3code", timeout: "10" }),
      );
      NodeAssert.equal(r.status, 1);
      NodeAssert.equal(r.json.code, "project_not_found");
    }

    const trust = await runWith(
      `process.stdout.write("Do you trust the contents of this project?\\r\\n"); setInterval(() => {}, 1000);`,
      startArgs({ timeout: "10" }),
    );
    NodeAssert.equal(trust.status, 1);
    NodeAssert.equal(trust.json.code, "workspace_untrusted");
  },
);

NodeTest.test(
  "PTY_SHIM surfaces non-zero exit code 42 and kills detached-stdio grandchild",
  { timeout: 10_000 },
  async () => {
    const signal = createChildSignal();
    await signal.listening;
    const stub = makeFakeAgy(
      `
const child = cp.spawn("node", ["-e", "const s = require('node:net').connect(process.argv[1], () => { s.write(String(process.pid)); }); setInterval(() => {}, 1000);", SOCK_PATH], { stdio: "ignore" });
fs.writeFileSync(CHILD_PID_FILE, String(child.pid));
child.unref();
setTimeout(() => process.exit(42), 150);
`,
      `const SOCK_PATH = ${JSON.stringify(signal.socketPath)};`,
    );
    try {
      const res = await stub.runAsync(startArgs({ timeout: "10" }));
      NodeAssert.equal(res.status, 1);
      NodeAssert.equal(res.json.code, "process_exited");
      NodeAssert.match(res.json.message, /42/);
      await signal.childClosed;
    } finally {
      signal.close();
      stub.cleanup();
    }
  },
);

NodeTest.test(
  "rejects traversal, repo injection, and prototype commands before spawning",
  async () => {
    const stub = makeFakeAgy(`process.exit(99);`);
    try {
      for (const bad of ["-evil", "a..b", "a\nb", ""]) {
        const res = await stub.runAsync(startArgs({ project: bad }));
        NodeAssert.equal(res.status, 2);
        NodeAssert.equal(res.json.code, "invalid_args");
      }
      for (const badRepo of ["../repo", "owner/..", "-owner/repo", "owner/a..b"]) {
        const res = await stub.runAsync(startArgs({ labRepo: badRepo }));
        NodeAssert.equal(res.status, 2);
        NodeAssert.equal(res.json.code, "invalid_args");
      }
      const protoCmd = await stub.runAsync(["toString"]);
      NodeAssert.equal(protoCmd.status, 2);
    } finally {
      stub.cleanup();
    }
  },
);
