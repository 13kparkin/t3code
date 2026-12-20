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
  NodeFS.writeFileSync(
    binPath,
    `#!/usr/bin/env node\nconst fs = require("node:fs");\nfs.writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));\n${body}\n`,
    { mode: 0o755 },
  );
  return {
    dir,
    argsFile,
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
    `console.log(JSON.stringify({ result: JSON.stringify({ triggers: [{ id: "trig_1", name: "agentboard acme T-12-task-1", environmentId: "env_1" }] }) }));`,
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
      "--tools",
      "RemoteTrigger",
      "--allowedTools",
      "RemoteTrigger",
      "--output-format",
      "json",
    ]);
  } finally {
    stub.cleanup();
  }
});

NodeTest.test("create validates flags and embeds fixed two-repo CCR spec", () => {
  const stub = makeFakeClaude(
    `console.log(JSON.stringify({ result: JSON.stringify({ triggerId: "trig_2", session: "${SESSION}" }) }));`,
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
    `console.log(JSON.stringify({ result: JSON.stringify({ runs: [{ session: "${SESSION}", status: "running", createdAt: "2026-12-20T00:00:00Z" }, { session: "https://bad", status: "running" }] }) }));`,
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
    `console.log(JSON.stringify({ result: JSON.stringify({ log: ${JSON.stringify(big)} }) }));`,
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
