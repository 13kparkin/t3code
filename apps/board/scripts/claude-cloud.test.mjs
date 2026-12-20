import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeURL from "node:url";

const SCRIPT = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "claude-cloud.mjs",
);

const LAB_BRANCH = "run/acme-app/acme/T-12/T-12-task-1";
const SESSION = "cse_01AbcDef";

function makeFakeClaude(body) {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "claude-cloud-test-"));
  const binPath = NodePath.join(dir, "claude");
  const argsFile = NodePath.join(dir, "argv.json");
  const metaFile = NodePath.join(dir, "meta.json");
  NodeFS.writeFileSync(
    binPath,
    `#!/usr/bin/env node\nconst fs = require("node:fs");\nfs.writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));\nfs.writeFileSync(${JSON.stringify(metaFile)}, JSON.stringify({ cwd: process.cwd(), mode: fs.statSync(process.cwd()).mode & 0o777 }));\n${body}\n`,
    { mode: 0o755 },
  );
  return {
    dir,
    argsFile,
    metaFile,
    run(args) {
      const result = NodeChildProcess.spawnSync(process.execPath, [SCRIPT, ...args], {
        encoding: "utf8",
        env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ""}` },
      });
      return {
        status: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
        json: result.stdout.trim() ? JSON.parse(result.stdout) : null,
      };
    },
    readArgs() {
      return JSON.parse(NodeFS.readFileSync(argsFile, "utf8"));
    },
    readMeta() {
      return JSON.parse(NodeFS.readFileSync(metaFile, "utf8"));
    },
    cleanup() {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    },
  };
}

NodeTest.test("check returns loggedIn and subscriptionType without leaking tokens", () => {
  const stub = makeFakeClaude(
    `console.log(JSON.stringify({ loggedIn: true, subscriptionType: "max", accessToken: "secret-should-not-leak" }));`,
  );
  try {
    const res = stub.run(["check"]);
    NodeAssert.equal(res.status, 0);
    NodeAssert.deepEqual(res.json, { ok: true, loggedIn: true, subscriptionType: "max" });
    NodeAssert.equal(res.stdout.includes("secret-should-not-leak"), false);
    NodeAssert.deepEqual(stub.readArgs(), ["auth", "status"]);
  } finally {
    stub.cleanup();
  }
});

NodeTest.test("list passes exact RemoteTrigger flags and parses triggers", () => {
  const stub = makeFakeClaude(
    `console.log(JSON.stringify({ num_turns: 1, result: JSON.stringify({ triggers: [{ id: "trig_1", name: "agentboard acme T-12-task-1", environmentId: "env_1" }] }) }));`,
  );
  try {
    const res = stub.run(["list"]);
    NodeAssert.equal(res.status, 0);
    NodeAssert.deepEqual(res.json, {
      ok: true,
      triggers: [{ id: "trig_1", name: "agentboard acme T-12-task-1", environmentId: "env_1" }],
    });
    const argv = stub.readArgs();
    NodeAssert.deepEqual(argv.slice(0, 12), [
      "-p",
      "--model",
      "haiku",
      "--no-session-persistence",
      "--permission-mode",
      "dontAsk",
      "--setting-sources",
      "",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--system-prompt",
      argv[11],
    ]);
    NodeAssert.match(argv[11], /untrusted data/i);
    NodeAssert.equal(argv.includes("--settings"), true);
    NodeAssert.equal(argv.includes("RemoteTrigger"), true);
    const meta = stub.readMeta();
    NodeAssert.equal(meta.mode, 0o700);
    NodeAssert.equal(NodeFS.existsSync(meta.cwd), false);
  } finally {
    stub.cleanup();
  }
});

NodeTest.test("create validates flags and embeds fixed two-repo CCR spec", () => {
  const stub = makeFakeClaude(
    `console.log(JSON.stringify({ num_turns: 1, result: JSON.stringify({ triggerId: "trig_2", session: "${SESSION}" }) }));`,
  );
  try {
    const res = stub.run([
      "create",
      "--name",
      "agentboard acme T-12-task-1",
      "--model",
      "claude-sonnet-5-5",
      "--env",
      "env_123",
      "--repo",
      "acme/app",
      "--lab-repo",
      "13kparkin/agent-lab",
      "--lab-branch",
      LAB_BRANCH,
    ]);
    NodeAssert.equal(res.status, 0);
    NodeAssert.deepEqual(res.json, { ok: true, triggerId: "trig_2", session: SESSION });
    const prompt = stub.readArgs().at(-1);
    NodeAssert.match(prompt, /https:\/\/github\.com\/acme\/app/);
    NodeAssert.match(prompt, /https:\/\/github\.com\/13kparkin\/agent-lab/);
    NodeAssert.match(prompt, /Read brief\.md on branch run\/acme-app\/acme\/T-12\/T-12-task-1/);
    NodeAssert.match(prompt, /"mcp_connections":\[\]/);
    NodeAssert.match(prompt, /"environment_id":"env_123"/);
    NodeAssert.match(prompt, /"model":"claude-sonnet-5-5"/);
    NodeAssert.match(prompt, /"name":"agentboard acme T-12-task-1"/);
  } finally {
    stub.cleanup();
  }
});

NodeTest.test("create and log reject malformed/injection arguments before spawning claude", () => {
  const stub = makeFakeClaude(`process.exit(99);`);
  try {
    const badName = stub.run([
      "create",
      "--name",
      "evil; rm -rf /",
      "--model",
      "claude-sonnet-5-5",
      "--env",
      "env_1",
      "--repo",
      "acme/app",
      "--lab-repo",
      "13kparkin/agent-lab",
      "--lab-branch",
      LAB_BRANCH,
    ]);
    NodeAssert.equal(badName.status, 2);
    NodeAssert.equal(badName.json.code, "invalid_args");

    const badBranch = stub.run([
      "create",
      "--name",
      "agentboard acme T-12-task-1",
      "--model",
      "claude-sonnet-5-5",
      "--env",
      "env_1",
      "--repo",
      "acme/app",
      "--lab-repo",
      "13kparkin/agent-lab",
      "--lab-branch",
      "main",
    ]);
    NodeAssert.equal(badBranch.status, 2);
    NodeAssert.equal(badBranch.json.code, "invalid_args");

    const badSession = stub.run(["log", "--session", "https://evil.example/x"]);
    NodeAssert.equal(badSession.status, 2);
    NodeAssert.equal(badSession.json.code, "invalid_args");

    for (const badRepo of ["../repo", "owner/..", "-owner/repo", "owner/a..b"]) {
      const res = stub.run([
        "create",
        "--name",
        "agentboard acme T-12-task-1",
        "--model",
        "claude-sonnet-5-5",
        "--env",
        "env_1",
        "--repo",
        badRepo,
        "--lab-repo",
        "13kparkin/agent-lab",
        "--lab-branch",
        LAB_BRANCH,
      ]);
      NodeAssert.equal(res.status, 2);
      NodeAssert.equal(res.json.code, "invalid_args");
    }

    const protoCmd = stub.run(["toString"]);
    NodeAssert.equal(protoCmd.status, 2);
    NodeAssert.equal(NodeFS.existsSync(stub.argsFile), false);
  } finally {
    stub.cleanup();
  }
});

NodeTest.test("list-runs filters out invalid session ids", () => {
  const stub = makeFakeClaude(
    `console.log(JSON.stringify({ num_turns: 1, result: JSON.stringify({ runs: [{ session: "${SESSION}", status: "running", createdAt: "2026-12-20T00:00:00Z" }, { session: "https://bad", status: "running" }] }) }));`,
  );
  try {
    const res = stub.run(["list-runs", "--trigger", "trig_1"]);
    NodeAssert.equal(res.status, 0);
    NodeAssert.deepEqual(res.json.runs, [
      { session: SESSION, status: "running", createdAt: "2026-12-20T00:00:00Z" },
    ]);
  } finally {
    stub.cleanup();
  }
});

NodeTest.test("log truncates output to 8 KB and tags untrusted true", () => {
  const big = "x".repeat(12_000);
  const stub = makeFakeClaude(
    `console.log(JSON.stringify({ num_turns: 1, result: JSON.stringify({ log: ${JSON.stringify(big)} }) }));`,
  );
  try {
    const res = stub.run(["log", "--session", SESSION]);
    NodeAssert.equal(res.status, 0);
    NodeAssert.equal(res.json.untrusted, true);
    NodeAssert.equal(res.json.session, SESSION);
    NodeAssert.ok(Buffer.byteLength(res.json.log, "utf8") < 8 * 1024 + 32);
    NodeAssert.match(res.json.log, /\.\.\.\[truncated\]$/);
  } finally {
    stub.cleanup();
  }
});

NodeTest.test("HTTP 429 usage_limit_reached fails closed", () => {
  const stub = makeFakeClaude(
    `console.log(JSON.stringify({ is_error: true, api_error_status: 429, error: "usage_limit_reached" })); process.exit(1);`,
  );
  try {
    const res = stub.run(["list"]);
    NodeAssert.equal(res.status, 1);
    NodeAssert.equal(res.json.ok, false);
    NodeAssert.equal(res.json.code, "usage_limit_reached");
  } finally {
    stub.cleanup();
  }
});

NodeTest.test(
  "non-429 error mentioning ticket T-429 is not misclassified as usage_limit_reached",
  () => {
    const stub = makeFakeClaude(
      `console.log(JSON.stringify({ is_error: true, error: "failed loading ticket T-429" })); process.exit(1);`,
    );
    try {
      const res = stub.run(["list"]);
      NodeAssert.equal(res.status, 1);
      NodeAssert.equal(res.json.code, "claude_error");
    } finally {
      stub.cleanup();
    }
  },
);

NodeTest.test(
  "PreToolUse hook enforces single matching RemoteTrigger action and num_turns bound",
  () => {
    const hookResultsName = "hook-res.json";
    const stub = makeFakeClaude(`
const cp = require("node:child_process");
const path = require("node:path");
const args = process.argv.slice(2);
const idx = args.indexOf("--settings");
const settingsPath = args[idx + 1];
const settingsMode = fs.statSync(settingsPath).mode & 0o777;
const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
const cmd = settings.hooks.PreToolUse[0].hooks[0].command;
const runHook = (input) => cp.spawnSync("sh", ["-c", cmd], { input, encoding: "utf8" }).status;
const results = {
  settingsMode,
  badJson: runHook("{not json"),
  wrongTool: runHook(JSON.stringify({ tool_name: "Bash", tool_input: { command: "id" } })),
  wrongAction: runHook(JSON.stringify({ tool_name: "RemoteTrigger", tool_input: { action: "create", session_id: "${SESSION}" } })),
  wrongSession: runHook(JSON.stringify({ tool_name: "RemoteTrigger", tool_input: { action: "get_run_log", session_id: "cse_other" } })),
  firstAllowed: runHook(JSON.stringify({ tool_name: "RemoteTrigger", tool_input: { action: "get_run_log", session_id: "${SESSION}" } })),
  secondDenied: runHook(JSON.stringify({ tool_name: "RemoteTrigger", tool_input: { action: "get_run_log", session_id: "${SESSION}" } })),
};
fs.writeFileSync(path.join(path.dirname(process.argv[1]), ${JSON.stringify(hookResultsName)}), JSON.stringify(results));
console.log(JSON.stringify({ num_turns: 1, result: JSON.stringify({ log: "ok" }) }));
`);
    try {
      const res = stub.run(["log", "--session", SESSION]);
      NodeAssert.equal(res.status, 0);
      const results = JSON.parse(
        NodeFS.readFileSync(NodePath.join(stub.dir, hookResultsName), "utf8"),
      );
      NodeAssert.deepEqual(results, {
        settingsMode: 0o600,
        badJson: 2,
        wrongTool: 2,
        wrongAction: 2,
        wrongSession: 2,
        firstAllowed: 0,
        secondDenied: 2,
      });
    } finally {
      stub.cleanup();
    }

    for (const badTurns of [3, null, "", undefined]) {
      const envPayload =
        badTurns === undefined
          ? `{ result: JSON.stringify({ triggers: [] }) }`
          : `{ num_turns: ${JSON.stringify(badTurns)}, result: JSON.stringify({ triggers: [] }) }`;
      const turnsStub = makeFakeClaude(`console.log(JSON.stringify(${envPayload}));`);
      try {
        const res = turnsStub.run(["list"]);
        NodeAssert.equal(res.status, 1);
        NodeAssert.equal(res.json.code, "too_many_turns");
      } finally {
        turnsStub.cleanup();
      }
    }
  },
);
