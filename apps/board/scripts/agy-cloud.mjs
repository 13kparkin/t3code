#!/usr/bin/env node
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const PROJECT_RE = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,119}$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const EFFORT_VALUES = new Set(["none", "low", "medium", "high", "xhigh", "max"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
const LAB_BRANCH_RE =
  /^run\/[A-Za-z0-9._-]+\/[a-z0-9-]+\/[A-Za-z0-9-]+\/[A-Za-z0-9][A-Za-z0-9-]{0,79}$/;

const USING_PROJECT_RE = /Using cloud project "([^"]+)" \(id=([0-9a-f-]+)\)/;
const CREATED_CONV_RE =
  /Created conversation ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
const UVM_STARTING_RE = /cloudproxy: starting on ACE uVM ([A-Za-z0-9_-]+)/;
const CLOUD_SUMMARIES_RE = /Cloud summaries:/;
const TRANSIENT_AUTH_RE = /You are not logged into Antigravity/i;
const AUTH_LOADED_RE = /keyringAuth: loaded token|OAuth: authenticated successfully/i;
const FATAL_AUTH_RE = /authentication required|No validated signed-in account|not eligible/i;
const PROJECT_NOT_FOUND_RE = /Project Not Found/i;
const QUOTA_RE =
  /INSUFFICIENT_G1_CREDITS_BALANCE|insufficient credits|quota\s+(?:exceeded|limit|exhausted)|out of quota|usage limit|RESOURCE_EXHAUSTED|(?:out of|at|no)\s+capacity|HTTP(?:\/\d(?:\.\d)?)?\s*429\b|status(?:\s+code)?[:=\s]+429\b|rate limit(?:ed| exceeded)?|TOO_MANY_REQUESTS/i;
const CONV_NOT_FOUND_RE = /Remote agent conversation not found|conversation not found/i;
const ANSI_RE = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;

const DEFAULT_START_TIMEOUT_S = 180;
const MAX_START_TIMEOUT_S = 300;
const DEFAULT_PEEK_WAIT_S = 15;
const MAX_PEEK_WAIT_S = 45;
const AUTH_GRACE_MS = 10_000;
const UVM_SETTLE_MS = 5_000;
const POLL_MS = 200;
const MAX_PTY_BYTES = 32 * 1024;
const MAX_SUMMARY_BYTES = 4 * 1024;

const PTY_SHIM =
  'import fcntl,os,pty,select,signal,sys,termios,time\nargv=sys.argv[1:]\nif not argv: sys.exit(2)\nm,sl=pty.openpty(); pid=os.fork()\nif pid==0:\n os.close(m); os.setsid()\n try: fcntl.ioctl(sl,termios.TIOCSCTTY,0)\n except OSError: pass\n for fd in (0,1,2): os.dup2(sl,fd)\n if sl>2: os.close(sl)\n try: os.execvp(argv[0],argv)\n except OSError: os._exit(127)\nos.close(sl); sg=None\ndef drain(t):\n try: r,_,_=select.select([m],[],[],t)\n except (InterruptedError,OSError): return False\n if not r: return False\n try: c=os.read(m,4096)\n except OSError: return False\n if not c: return False\n try: os.write(1,c)\n except OSError: pass\n return True\ndef kg(g):\n try: os.killpg(pid,signal.SIGTERM)\n except OSError: return\n reaped,dl=False,time.monotonic()+g\n while time.monotonic()<dl:\n  drain(0.05)\n  if not reaped:\n   try: reaped=os.waitpid(pid,os.WNOHANG)[0]==pid\n   except ChildProcessError: reaped=True\n  if reaped:\n   try: os.killpg(pid,0)\n   except OSError: return\n try: os.killpg(pid,signal.SIGKILL)\n except OSError: pass\n if not reaped:\n  try: os.waitpid(pid,0)\n  except ChildProcessError: pass\ndef on_sig(_s,_f): global sg; sg=5.0\nfor x in (signal.SIGTERM,signal.SIGINT,signal.SIGHUP): signal.signal(x,on_sig)\nso,ec,rp=True,0,False\ntry:\n while sg is None:\n  try: rd,_,_=select.select([m,0] if so else [m],[],[],0.1)\n  except InterruptedError: continue\n  except OSError: break\n  if 0 in rd:\n   try: d=os.read(0,1024)\n   except OSError: d=b""\n   if not d: so,sg=False,3.0; break\n  if m in rd and not drain(0): break\n  try:\n   dn,st=os.waitpid(pid,os.WNOHANG)\n   if dn==pid:\n    rp=True; ec=os.waitstatus_to_exitcode(st)\n    while drain(0.05): pass\n    break\n  except ChildProcessError: rp=True; break\n if sg is not None: kg(sg); ec=0\n else:\n  if not rp:\n   try: _,st=os.waitpid(pid,0); ec=os.waitstatus_to_exitcode(st)\n   except ChildProcessError: pass\n  kg(1.0)\nfinally:\n try: os.close(m)\n except OSError: pass\nsys.exit(ec)';

class CliError extends Error {
  constructor(code, message, exitCode = 1, extra = {}) {
    super(message);
    this.code = code;
    this.exitCode = exitCode;
    this.extra = extra;
  }
}

const asString = (value) =>
  Object.prototype.toString.call(value) === "[object String]" ? value : null;
const emit = (payload) => process.stdout.write(`${JSON.stringify(payload)}\n`);
const abort = (code, message, exitCode = 1, extra = {}) => {
  throw new CliError(code, message, exitCode, extra);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stripAnsi = (text) => text.replace(ANSI_RE, "").replace(/\r/g, "");
const isValidProject = (value) => value !== null && PROJECT_RE.test(value) && !value.includes("..");

function parseFlags(argv) {
  const flags = Object.create(null);
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error(`unexpected argument: ${token}`);
    const eq = token.indexOf("=");
    if (eq !== -1) {
      flags[token.slice(2, eq)] = token.slice(eq + 1);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) throw new Error(`missing value for --${key}`);
    flags[key] = next;
    i += 1;
  }
  return flags;
}

function requireProject(flags) {
  const value = asString(flags.project);
  if (!isValidProject(value)) {
    throw new Error(
      "invalid --project: use letters, digits, spaces, '.', '_', '/', or '-' without leading '-' or '..'",
    );
  }
  return value;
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

function parseSeconds(flags, name, fallback, max) {
  if (flags[name] === undefined) return fallback * 1000;
  if (!/^[0-9]+$/.test(flags[name])) throw new Error(`invalid --${name}: expected integer seconds`);
  const value = Number(flags[name]);
  if (value < 1 || value > max) throw new Error(`invalid --${name}: expected 1..${max} seconds`);
  return value * 1000;
}

function truncateUtf8(text, maxBytes) {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return text;
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end -= 1;
  return `${buf.subarray(0, end).toString("utf8")}\n...[truncated]`;
}

function readLog(logFile) {
  try {
    return NodeFS.readFileSync(logFile, "utf8");
  } catch {
    return "";
  }
}

function allocateLogDir() {
  const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "agy-cloud-"));
  NodeFS.chmodSync(tmpDir, 0o700);
  const logDir = NodePath.join(tmpDir, "log");
  NodeFS.mkdirSync(logDir, { mode: 0o700 });
  return { tmpDir, logFile: NodePath.join(logDir, "run.log") };
}

function spawnPty(agyArgv) {
  const child = NodeChildProcess.spawn("python3", ["-c", PTY_SHIM, ...agyArgv], {
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: "1", TERM: "xterm-256color" },
  });
  let ring = Buffer.alloc(0);
  let stderr = "";
  let exited = false;
  let exitCode = null;
  let spawnError = null;
  const closed = new Promise((resolve) => {
    child.on("error", (error) => {
      spawnError = error;
      exited = true;
      resolve();
    });
    child.on("close", (code) => {
      exited = true;
      exitCode = code;
      resolve();
    });
  });
  child.stdout.on("data", (chunk) => {
    const buf = Buffer.concat([ring, chunk]);
    ring = buf.length > MAX_PTY_BYTES ? buf.subarray(buf.length - MAX_PTY_BYTES) : buf;
  });
  child.stderr.on("data", (chunk) => {
    stderr = `${stderr}${chunk.toString("utf8")}`.slice(-4096);
  });
  const stop = async () => {
    if (!exited) {
      child.kill("SIGTERM");
      const timer = setTimeout(() => {
        if (!exited) child.kill("SIGKILL");
      }, 6_500);
      timer.unref();
      await closed;
      clearTimeout(timer);
    }
    child.stdin.end();
  };
  return {
    getScreen: () => stripAnsi(ring.toString("utf8")),
    getStderr: () => stderr,
    isExited: () => exited,
    getExitCode: () => exitCode,
    getSpawnError: () => spawnError,
    stop,
  };
}

function detectFatalMarker(text, elapsedMs) {
  if (PROJECT_NOT_FOUND_RE.test(text)) {
    return { code: "project_not_found", message: "Antigravity remote project was not found." };
  }
  if (QUOTA_RE.test(text)) {
    return { code: "quota_exceeded", message: "Antigravity quota or credits exhausted." };
  }
  if (FATAL_AUTH_RE.test(text)) {
    return {
      code: "auth_required",
      message: "Antigravity authentication required. Run `agy login`.",
    };
  }
  if (elapsedMs >= AUTH_GRACE_MS && TRANSIENT_AUTH_RE.test(text) && !AUTH_LOADED_RE.test(text)) {
    return {
      code: "auth_required",
      message: "Antigravity is not logged in after 10s keyring grace window.",
    };
  }
  return null;
}

const execText = (cmd, args) =>
  NodeChildProcess.execFileSync(cmd, args, {
    shell: false,
    timeout: 15_000,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

function handleCheck() {
  try {
    execText("python3", ["-c", "import pty"]);
  } catch {
    abort("pty_unavailable", "python3 with stdlib pty module is required.", 1);
  }
  let version;
  try {
    version = execText("agy", ["--version"]);
  } catch (error) {
    abort(
      error?.code === "ENOENT" ? "cli_missing" : "cli_error",
      error?.code === "ENOENT" ? "agy CLI not found on PATH." : "Failed to read agy version.",
      1,
    );
  }
  try {
    const status = execText("agy", ["login", "--status"]);
    if (!/^\s*signed in\b/im.test(status) || /\bnot\s+signed\s+in\b/i.test(status)) {
      abort("auth_required", "Antigravity CLI is not signed in. Run `agy login`.", 1, {
        version,
        signedIn: false,
      });
    }
  } catch {
    abort("auth_required", "Antigravity CLI is not signed in. Run `agy login`.", 1, {
      version,
      signedIn: false,
    });
  }
  emit({ ok: true, version, signedIn: true });
}

let interruptedSignal = null;
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    interruptedSignal = sig;
  });
}

async function handleStart(flags) {
  const project = requireProject(flags);
  const model = requireFlag(flags, "model", MODEL_RE, "valid model slug");
  const effort = flags.effort;
  if (effort !== undefined && !EFFORT_VALUES.has(effort)) {
    throw new Error("invalid --effort: expected none, low, medium, high, xhigh, or max");
  }
  const labRepo = requireRepo(flags, "lab-repo");
  const labBranch = requireFlag(flags, "lab-branch", LAB_BRANCH_RE, "valid lab branch");
  const timeoutMs = parseSeconds(flags, "timeout", DEFAULT_START_TIMEOUT_S, MAX_START_TIMEOUT_S);
  const prompt = `You are in a cloud workspace with the project repo and lab repo attached. Fetch and check out branch ${labBranch} of ${labRepo}, read brief.md and role.md on that branch, and follow brief.md exactly.`;
  const { tmpDir, logFile } = allocateLogDir();
  const agyArgv = [
    "agy",
    "--remote-agent",
    `--project=${project}`,
    `--model=${model}`,
    ...(effort === undefined ? [] : [`--effort=${effort}`]),
    `--log-file=${logFile}`,
    "-i",
    prompt,
  ];
  let proc = null;
  const startedAt = performance.now();
  let projectName = null;
  let projectId = null;
  let conversation = null;
  let uvmId = null;
  let uvmStartedAt = null;
  let uvmLogOffset = 0;

  try {
    proc = spawnPty(agyArgv);
    while (true) {
      if (interruptedSignal !== null) {
        abort("interrupted", `Received ${interruptedSignal} before ACE uVM settled.`, 1, {
          conversation,
        });
      }
      const elapsedMs = performance.now() - startedAt;
      const log = readLog(logFile);
      const projMatch = USING_PROJECT_RE.exec(log);
      if (projMatch !== null) {
        projectName = projMatch[1];
        projectId = projMatch[2];
      }
      const convMatch = CREATED_CONV_RE.exec(log);
      if (convMatch !== null) conversation = convMatch[1];
      if (uvmId === null) {
        const uvmMatch = UVM_STARTING_RE.exec(log);
        if (uvmMatch !== null) {
          uvmId = uvmMatch[1];
          uvmStartedAt = performance.now();
          uvmLogOffset = Math.max(0, log.indexOf(uvmMatch[0]));
        }
      }
      const fatal = detectFatalMarker(log, elapsedMs);
      if (fatal !== null) abort(fatal.code, fatal.message, 1, { conversation });
      if (uvmId !== null && uvmStartedAt !== null) {
        const settled =
          CLOUD_SUMMARIES_RE.test(log.slice(uvmLogOffset)) ||
          performance.now() - uvmStartedAt >= UVM_SETTLE_MS;
        if (settled) {
          if (conversation === null || !UUID_RE.test(conversation)) {
            abort(
              "missing_conversation",
              "ACE uVM started but no valid conversation UUID was captured.",
              1,
            );
          }
          emit({
            ok: true,
            driver: "antigravity",
            project: isValidProject(projectName) ? projectName : project,
            projectId,
            conversation,
            uvmId,
          });
          return;
        }
      }
      const spawnError = proc.getSpawnError();
      if (spawnError !== null) {
        abort("pty_unavailable", `Failed to start python3 PTY shim: ${spawnError.message}`, 1);
      }
      if (proc.isExited()) {
        const postFatal = detectFatalMarker(`${log}\n${proc.getStderr()}`, elapsedMs);
        if (postFatal !== null) abort(postFatal.code, postFatal.message, 1, { conversation });
        abort(
          "process_exited",
          `agy exited with code ${proc.getExitCode() ?? "unknown"} before ACE uVM settled.`,
          1,
          { conversation },
        );
      }
      if (elapsedMs >= timeoutMs) {
        abort(
          "provisioning_timeout",
          "Timed out waiting for Antigravity ACE uVM provisioning checkpoint.",
          1,
          { conversation },
        );
      }
      await sleep(POLL_MS);
    }
  } finally {
    if (proc !== null) await proc.stop();
    NodeFS.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function peekStateFromText(text) {
  const filtered = text
    .split("\n")
    .filter(
      (line) => !/Ignoring IDLE update/i.test(line) && !/Singleflight refresh failed/i.test(line),
    )
    .join("\n");
  if (/\bIDLE\b/.test(filtered)) return "idle";
  if (/\bWAITING\b/.test(filtered)) return "waiting";
  if (/\bRUNNING\b/.test(filtered)) return "running";
  if (/\bERROR\b/.test(filtered)) return "error";
  return "unknown";
}

async function handlePeek(flags) {
  const project = requireProject(flags);
  const conversation = requireFlag(flags, "conversation", UUID_RE, "RFC-4122 UUID");
  const waitMs = parseSeconds(flags, "wait", DEFAULT_PEEK_WAIT_S, MAX_PEEK_WAIT_S);
  const { tmpDir, logFile } = allocateLogDir();
  let proc = null;
  const startedAt = performance.now();

  try {
    proc = spawnPty([
      "agy",
      "--remote-agent",
      `--project=${project}`,
      `--conversation=${conversation}`,
      `--log-file=${logFile}`,
    ]);
    while (true) {
      if (interruptedSignal !== null) {
        abort("interrupted", `Received ${interruptedSignal} during peek.`, 1, { conversation });
      }
      const elapsedMs = performance.now() - startedAt;
      const log = readLog(logFile);
      if (CONV_NOT_FOUND_RE.test(log)) {
        abort("not_found", `Remote agent conversation ${conversation} not found.`, 1, {
          conversation,
        });
      }
      const fatal = detectFatalMarker(log, elapsedMs);
      if (fatal !== null) abort(fatal.code, fatal.message, 1, { conversation });
      const spawnError = proc.getSpawnError();
      if (spawnError !== null) {
        abort("pty_unavailable", `Failed to start python3 PTY shim: ${spawnError.message}`, 1);
      }
      if (proc.isExited() || elapsedMs >= waitMs) {
        const finalLog = stripAnsi(readLog(logFile));
        const finalScreen = proc.getScreen();
        if (CONV_NOT_FOUND_RE.test(finalLog)) {
          abort("not_found", `Remote agent conversation ${conversation} not found.`, 1, {
            conversation,
          });
        }
        if (proc.isExited()) {
          const postFatal = detectFatalMarker(`${finalLog}\n${proc.getStderr()}`, elapsedMs);
          if (postFatal !== null) abort(postFatal.code, postFatal.message, 1, { conversation });
          const exitCode = proc.getExitCode();
          if (exitCode !== 0) {
            abort(
              "process_exited",
              `agy exited with code ${exitCode ?? "unknown"} during peek.`,
              1,
              { conversation },
            );
          }
        }
        const source = finalScreen.trim() !== "" ? finalScreen : finalLog;
        emit({
          ok: true,
          conversation,
          state: peekStateFromText(source),
          summary: truncateUtf8(
            finalScreen.trim() || finalLog.trim() || "(no output captured)",
            MAX_SUMMARY_BYTES,
          ),
          untrusted: true,
        });
        return;
      }
      await sleep(POLL_MS);
    }
  } finally {
    if (proc !== null) await proc.stop();
    NodeFS.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const COMMANDS = { check: handleCheck, start: handleStart, peek: handlePeek };

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const handler =
    command !== undefined && Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
  if (handler === undefined) {
    process.stderr.write("usage: agy-cloud.mjs <check|start|peek> [flags]\n");
    process.exit(2);
  }
  try {
    await handler(parseFlags(rest));
  } catch (error) {
    if (error instanceof CliError) {
      emit({ ok: false, code: error.code, message: error.message, ...error.extra });
      process.exit(error.exitCode);
    }
    emit({
      ok: false,
      code: "invalid_args",
      message: error instanceof Error ? error.message : String(error),
    });
    process.exit(2);
  }
}

if (process.argv[1] === NodeURL.fileURLToPath(import.meta.url)) {
  await main();
}
