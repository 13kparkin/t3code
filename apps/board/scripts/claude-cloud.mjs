#!/usr/bin/env node
import * as NodeChildProcess from "node:child_process";
import * as NodeURL from "node:url";

const NAME_RE = /^agentboard [a-z0-9-]+ [A-Za-z0-9][A-Za-z0-9-]{0,79}$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
const LAB_BRANCH_RE =
  /^run\/[A-Za-z0-9._-]+\/[a-z0-9-]+\/[A-Za-z0-9-]+\/[A-Za-z0-9][A-Za-z0-9-]{0,79}$/;
const SESSION_RE = /^(cse|session)_[A-Za-z0-9]+$/;
const USAGE_LIMIT_RE = /\b429\b|usage_limit_reached|weekly limit|rate limit/i;

const DEFAULT_TIMEOUT_S = 120;
const MAX_TIMEOUT_S = 300;
const MAX_LOG_BYTES = 8 * 1024;
const MAX_BUFFER_BYTES = 4 * 1024 * 1024;

const asString = (value) =>
  Object.prototype.toString.call(value) === "[object String]" ? value : null;
const asRecord = (value) =>
  Object.prototype.toString.call(value) === "[object Object]" ? value : null;

function emit(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function fail(code, message, exitCode = 1, extra = {}) {
  emit({ ok: false, code, message, ...extra });
  process.exit(exitCode);
}

function parseFlags(argv) {
  const flags = Object.create(null);
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      throw new Error(`unexpected argument: ${token}`);
    }
    const eq = token.indexOf("=");
    if (eq !== -1) {
      flags[token.slice(2, eq)] = token.slice(eq + 1);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      throw new Error(`missing value for --${key}`);
    }
    flags[key] = next;
    i += 1;
  }
  return flags;
}

function requireFlag(flags, name, pattern, label) {
  const value = asString(flags[name]);
  if (value === null || !pattern.test(value)) {
    throw new Error(`invalid --${name}: expected ${label}`);
  }
  return value;
}

function requireRepo(flags, name) {
  const value = requireFlag(flags, name, REPO_RE, "<owner>/<repo>");
  if (value.split("/").some((part) => part === "." || part.includes(".."))) {
    throw new Error(`invalid --${name}: expected <owner>/<repo> without '..'`);
  }
  return value;
}

function parseTimeoutMs(flags) {
  if (flags.timeout === undefined) return DEFAULT_TIMEOUT_S * 1000;
  if (!/^[0-9]+$/.test(flags.timeout)) {
    throw new Error("invalid --timeout: expected integer seconds");
  }
  const seconds = Number(flags.timeout);
  if (seconds < 1 || seconds > MAX_TIMEOUT_S) {
    throw new Error(`invalid --timeout: expected 1..${MAX_TIMEOUT_S} seconds`);
  }
  return seconds * 1000;
}

function truncateUtf8(text, maxBytes) {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return text;
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end -= 1;
  return `${buf.subarray(0, end).toString("utf8")}\n...[truncated]`;
}

function parseJsonRecord(text) {
  try {
    return asRecord(JSON.parse(text));
  } catch {
    return null;
  }
}

function extractJsonObject(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const direct = parseJsonRecord(trimmed);
  if (direct !== null) return direct;
  const fenced = [...trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  for (let i = fenced.length - 1; i >= 0; i -= 1) {
    const block = parseJsonRecord(fenced[i][1].trim());
    if (block !== null) return block;
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  return firstBrace !== -1 && lastBrace > firstBrace
    ? parseJsonRecord(trimmed.slice(firstBrace, lastBrace + 1))
    : null;
}

function classifyFailure(stdoutText, stderrText, error) {
  const combined = `${stdoutText}\n${stderrText}\n${error?.message ?? ""}`;
  const envelope = extractJsonObject(stdoutText);
  if (USAGE_LIMIT_RE.test(combined) || envelope?.api_error_status === 429) {
    return {
      code: "usage_limit_reached",
      message: "Claude usage or rate limit reached (HTTP 429).",
    };
  }
  if (error?.code === "ENOENT") {
    return { code: "cli_missing", message: "claude CLI not found on PATH." };
  }
  if (error?.killed || error?.signal === "SIGTERM") {
    return { code: "timeout", message: "claude command timed out." };
  }
  const detail =
    asString(envelope?.error) ??
    asString(envelope?.result) ??
    (stderrText.trim() || error?.message || "claude command failed.");
  return { code: "claude_error", message: detail.slice(0, 400) };
}

function runClaude(argv, timeoutMs) {
  try {
    return NodeChildProcess.execFileSync("claude", argv, {
      shell: false,
      timeout: timeoutMs,
      encoding: "utf8",
      maxBuffer: MAX_BUFFER_BYTES,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const classified = classifyFailure(
      asString(error?.stdout) ?? "",
      asString(error?.stderr) ?? "",
      error,
    );
    fail(classified.code, classified.message, 1);
  }
}

function invokeRemoteTrigger(prompt, timeoutMs) {
  const stdout = runClaude(
    [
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
      prompt,
    ],
    timeoutMs,
  );
  const envelope = extractJsonObject(stdout);
  if (envelope === null) {
    fail("bad_output", "claude did not return a JSON envelope.", 1);
  }
  if (envelope.api_error_status === 429 || envelope.is_error === true) {
    const classified = classifyFailure(stdout, "", null);
    fail(classified.code, classified.message, 1);
  }
  const resultText = asString(envelope.result);
  if (resultText === null) {
    fail("bad_output", "claude envelope did not contain a result string.", 1);
  }
  const inner = extractJsonObject(resultText);
  if (inner === null) {
    fail("bad_output", "RemoteTrigger response did not contain valid JSON.", 1);
  }
  return inner;
}

function handleCheck(flags) {
  const stdout = runClaude(["auth", "status"], parseTimeoutMs(flags));
  const parsed = extractJsonObject(stdout);
  if (parsed === null) fail("bad_output", "claude auth status did not return JSON.", 1);
  const subscriptionType = asString(parsed.subscriptionType);
  if (parsed.loggedIn !== true) {
    fail("auth_required", "Claude CLI is not signed in. Run `claude login`.", 1, {
      loggedIn: false,
      subscriptionType,
    });
  }
  emit({ ok: true, loggedIn: true, subscriptionType });
}

function handleList(flags) {
  const data = invokeRemoteTrigger(
    'Call RemoteTrigger with action "list". Return ONLY a JSON object with shape {"triggers":[{"id":"...","name":"...","environmentId":"..."}]}. Do not add prose.',
    parseTimeoutMs(flags),
  );
  const triggers = (Array.isArray(data.triggers) ? data.triggers : []).flatMap((raw) => {
    const entry = asRecord(raw);
    const id = asString(entry?.id);
    if (entry === null || id === null || !ID_RE.test(id)) return [];
    const envId = asString(entry.environmentId);
    return [
      {
        id,
        name: (asString(entry.name) ?? "").slice(0, 128),
        environmentId: envId !== null && ID_RE.test(envId) ? envId : null,
      },
    ];
  });
  emit({ ok: true, triggers });
}

function handleCreate(flags) {
  const timeoutMs = parseTimeoutMs(flags);
  const name = requireFlag(flags, "name", NAME_RE, "agentboard <board> <run-id>");
  const model = requireFlag(flags, "model", MODEL_RE, "valid model slug");
  const env = requireFlag(flags, "env", ID_RE, "valid environment id");
  const repo = requireRepo(flags, "repo");
  const labRepo = requireRepo(flags, "lab-repo");
  const labBranch = requireFlag(flags, "lab-branch", LAB_BRANCH_RE, "valid lab branch");
  const spec = {
    name,
    model,
    mcp_connections: [],
    job_config: {
      ccr: {
        environment_id: env,
        session_context: {
          sources: [
            { git_repository: { url: `https://github.com/${repo}` } },
            { git_repository: { url: `https://github.com/${labRepo}` } },
          ],
        },
        prompt: `Read brief.md on branch ${labBranch} in the lab clone and act on it.`,
      },
    },
  };
  const data = invokeRemoteTrigger(
    `Call RemoteTrigger with action "create" using this exact trigger specification JSON: ${JSON.stringify(spec)}. Return ONLY a JSON object with shape {"triggerId":"...","session":"..."} (session may be null). Do not add prose.`,
    timeoutMs,
  );
  const rawTriggerId = asString(data.triggerId);
  const rawSession = asString(data.session);
  if (rawTriggerId === null || !ID_RE.test(rawTriggerId)) {
    fail("bad_output", "RemoteTrigger create did not return a valid triggerId.", 1);
  }
  emit({
    ok: true,
    triggerId: rawTriggerId,
    session: rawSession !== null && SESSION_RE.test(rawSession) ? rawSession : null,
  });
}

function handleListRuns(flags) {
  const timeoutMs = parseTimeoutMs(flags);
  const trigger = requireFlag(flags, "trigger", ID_RE, "valid trigger id");
  const data = invokeRemoteTrigger(
    `Call RemoteTrigger with action "list_runs" and trigger_id "${trigger}". Return ONLY a JSON object with shape {"runs":[{"session":"...","status":"...","createdAt":"..."}]}. Do not add prose.`,
    timeoutMs,
  );
  const runs = (Array.isArray(data.runs) ? data.runs : []).flatMap((raw) => {
    const entry = asRecord(raw);
    const session = asString(entry?.session);
    if (entry === null || session === null || !SESSION_RE.test(session)) return [];
    return [
      {
        session,
        status: asString(entry.status) ?? "unknown",
        createdAt: asString(entry.createdAt),
      },
    ];
  });
  emit({ ok: true, runs });
}

function handleLog(flags) {
  const timeoutMs = parseTimeoutMs(flags);
  const session = requireFlag(flags, "session", SESSION_RE, "cse_... or session_...");
  const data = invokeRemoteTrigger(
    `Call RemoteTrigger with action "get_run_log" and session_id "${session}". Return ONLY a JSON object with shape {"log":"..."}. Do not add prose.`,
    timeoutMs,
  );
  emit({
    ok: true,
    session,
    log: truncateUtf8(asString(data.log) ?? "", MAX_LOG_BYTES),
    untrusted: true,
  });
}

const COMMANDS = {
  check: handleCheck,
  list: handleList,
  create: handleCreate,
  "list-runs": handleListRuns,
  log: handleLog,
};

function main() {
  const [command, ...rest] = process.argv.slice(2);
  const handler =
    command !== undefined && Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
  if (handler === undefined) {
    process.stderr.write("usage: claude-cloud.mjs <check|list|create|list-runs|log> [flags]\n");
    process.exit(2);
  }
  try {
    handler(parseFlags(rest));
  } catch (error) {
    fail("invalid_args", error instanceof Error ? error.message : String(error), 2);
  }
}

if (process.argv[1] === NodeURL.fileURLToPath(import.meta.url)) {
  main();
}
