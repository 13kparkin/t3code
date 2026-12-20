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

const USING_PROJECT_RE = /Using cloud project "([^"]+)" \(id=([0-9a-f-]+)\)/i;
const CREATED_CONV_RE =
  /Created conversation ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
const UVM_STARTING_RE = /cloudproxy: starting on ACE uVM ([A-Za-z0-9_-]+)/;
const CLOUD_SUMMARIES_RE = /Cloud summaries:/;
const TRANSIENT_AUTH_RE = /You are not logged into Antigravity/i;
const AUTH_LOADED_RE = /keyringAuth: loaded token|OAuth: authenticated successfully/i;
const FATAL_AUTH_RE = /authentication required|No validated signed-in account|not eligible/i;
const PROJECT_NOT_FOUND_RE = /Cloud project "[^"]*" not found|Project Not Found/i;
const WORKSPACE_UNTRUSTED_RE =
  /^\s*(?:[│┃║]\s*)?Do you trust the contents of this project\?(?:\s*[│┃║])?\s*$/im;
const REMOTE_ATTACHED_RE =
  /Created conversation [0-9a-f-]+|Warming up the remote environment of conversation "[0-9a-f-]+"|cloudproxy: starting on ACE uVM|Cloud summaries:/i;
const QUOTA_RE =
  /INSUFFICIENT_G1_CREDITS_BALANCE|insufficient credits|quota\s+(?:exceeded|limit|exhausted)|out of quota|usage limit|RESOURCE_EXHAUSTED|(?:out of|at|no)\s+capacity|HTTP(?:\/\d(?:\.\d)?)?\s*429\b|status(?:\s+code)?[:=\s]+429\b|rate limit(?:ed| exceeded)?|TOO_MANY_REQUESTS/i;
const CONV_NOT_FOUND_RE =
  /Remote agent conversation(?:\s+[0-9a-f-]+)?\s+not found|conversation not found/i;
const ANSI_RE = /\x1b(?:\[[0-9:;<=>?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;
const EMAIL_RE =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}/g;
const GLOG_PREFIX_RE = /^[IWEF]\d{4}\s+\d{2}:\d{2}:\d{2}\.\d+\s+\d+\s+\S+:\d+\]\s*/;
const PEEK_NOISE_RE =
  /[\u2800-\u28ff▄▀]|^(?:Antigravity CLI \d[^\n]*|[^()]*\(Google AI [^)]+\)|remote workspace|Auto is now the default agent mode|Press Shift\+Tab[^\n]*|esc to dismiss|\? for shortcuts[^\n]*|Signed in as\b[^\n]*|remote\s+·\s+[^\n]*|↑\/↓\s*Navigate[^\n]*|enter\s+Confirm[^\n]*|>|[─━│┃┌┐└┘├┤┬┴┼╭╮╰╯═║╔╗╚╝╠╣╦╩╬\s]+|Loading conversation(?:\.{0,3}|\u2026)?)$/i;
const PEEK_LOG_RE =
  /Warming up the remote environment|Cloud summaries:|cloudproxy: starting on ACE uVM|\b(?:IDLE|WAITING|RUNNING|ERROR)\b/;

const [DEFAULT_START_TIMEOUT_S, MAX_START_TIMEOUT_S] = [180, 300];
const [DEFAULT_PEEK_WAIT_S, MAX_PEEK_WAIT_S] = [15, 45];
const [AUTH_GRACE_MS, UVM_SETTLE_MS, POLL_MS] = [10_000, 5_000, 200];
const [MAX_PTY_BYTES, MAX_SUMMARY_BYTES] = [32 * 1024, 4 * 1024];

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
const stripAnsi = (text) =>
  text
    .replace(ANSI_RE, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
const isValidProject = (value) => value !== null && PROJECT_RE.test(value) && !value.includes("..");

function parseFlags(argv) {
  const flags = Object.create(null);
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error(`unexpected argument: ${token}`);
    const eq = token.indexOf("=");
    if (eq !== -1) {
      flags[token.slice(2, eq)] = token.slice(eq + 1);
    } else {
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) {
        throw new Error(`missing value for --${token.slice(2)}`);
      }
      flags[token.slice(2)] = next;
    }
  }
  return flags;
}
function requireProject(flags) {
  const value = asString(flags.project);
  if (!isValidProject(value)) throw new Error("invalid --project");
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

function truncateTailUtf8(text, maxBytes) {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return text;
  let start = buf.length - maxBytes;
  while (start < buf.length && (buf[start] & 0xc0) === 0x80) start += 1;
  return `...[truncated]\n${buf.subarray(start).toString("utf8")}`;
}
const redact = (s) => s.replace(EMAIL_RE, "[redacted]").trim();
const cleanPeekScreen = (text) => {
  let [out, spinning] = [[], false];
  for (const l of text.split("\n").map(redact)) {
    if (!l || PEEK_NOISE_RE.test(l.replace(/^[┃│║]\s*/, ""))) {
      if (/[\u2800-\u28ff]/.test(l)) spinning = true;
      continue;
    }
    if (spinning && "Loading conversation...".includes(l.replace(/\u2026/g, "..."))) continue;
    spinning = false;
    if (out.at(-1) !== l) out.push(l);
  }
  return out.join("\n");
};
const summarizePeekLog = (log) =>
  stripAnsi(log)
    .split("\n")
    .filter(
      (l) => !/Ignoring IDLE update|Singleflight refresh failed/i.test(l) && PEEK_LOG_RE.test(l),
    )
    .map((l) => redact(l.replace(GLOG_PREFIX_RE, "")))
    .filter((l, i, arr) => l && (i === 0 || arr[i - 1] !== l))
    .join("\n");
function readLog(logFile) {
  try {
    return NodeFS.readFileSync(logFile, "utf8");
  } catch {
    return "";
  }
}
function allocateWorkspace() {
  const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "agy-cloud-"));
  NodeFS.chmodSync(tmpDir, 0o700);
  const logDir = NodePath.join(tmpDir, "log");
  const cwdDir = NodePath.join(tmpDir, "cwd");
  NodeFS.mkdirSync(logDir, { mode: 0o700 });
  NodeFS.mkdirSync(cwdDir, { mode: 0o700 });
  const workDir = NodeFS.realpathSync(cwdDir);
  const settingsPath = NodePath.join(tmpDir, "settings.json");
  NodeFS.writeFileSync(settingsPath, JSON.stringify({ trustedWorkspaces: [workDir] }), {
    mode: 0o600,
  });
  return { tmpDir, workDir, settingsPath, logFile: NodePath.join(logDir, "run.log") };
}
function spawnPty(agyArgv, cwd) {
  const child = NodeChildProcess.spawn("python3", ["-c", PTY_SHIM, ...agyArgv], {
    cwd,
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: "1", TERM: "xterm-256color" },
  });
  let [ring, stderr, exited, exitCode, spawnError] = [Buffer.alloc(0), "", false, null, null];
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

const assertTrustedScreen = (screen, log, conv, attached = false) => {
  if (attached || REMOTE_ATTACHED_RE.test(log) || !WORKSPACE_UNTRUSTED_RE.test(screen)) return;
  if (peekStateFromText(cleanPeekScreen(screen)) === "unknown")
    abort("workspace_untrusted", "Antigravity blocked on a local workspace trust prompt.", 1, {
      conversation: conv,
    });
};
const assertConvFound = (log, screen, conv) => {
  const low = conv.toLowerCase();
  const exact = new RegExp(`Remote agent conversation\\s+${low}\\s+not found`, "i");
  const screenMissing =
    !log.toLowerCase().includes(`conversation "${low}"`) &&
    /(?:^|\n)\s*⚠\s*Conversation Not Found\b/i.test(screen) &&
    exact.test(screen);
  if (CONV_NOT_FOUND_RE.test(log) || screenMissing) {
    abort("not_found", `Remote agent conversation ${conv} not found.`, 1, { conversation: conv });
  }
};
function matchProjectOrAbort(log, requestedProject, conversation) {
  const match = USING_PROJECT_RE.exec(log);
  if (match === null) return null;
  const [, name, id] = match;
  if (name !== requestedProject && id.toLowerCase() !== requestedProject.toLowerCase()) {
    abort(
      "project_not_found",
      `Antigravity opened cloud project "${name.slice(0, 120)}" instead of "${requestedProject}".`,
      1,
      { conversation },
    );
  }
  return { name, id };
}
function detectFatalMarker(text, elapsedMs) {
  if (PROJECT_NOT_FOUND_RE.test(text)) {
    return { code: "project_not_found", message: "Antigravity remote project was not found." };
  }
  if (QUOTA_RE.test(text)) {
    return { code: "quota_exceeded", message: "Antigravity quota or credits exhausted." };
  }
  if (FATAL_AUTH_RE.test(text)) {
    return { code: "auth_required", message: "Antigravity auth required. Run `agy login`." };
  }
  if (elapsedMs >= AUTH_GRACE_MS && TRANSIENT_AUTH_RE.test(text) && !AUTH_LOADED_RE.test(text)) {
    return {
      code: "auth_required",
      message: "Antigravity is not logged in after 10s keyring grace window.",
    };
  }
  return null;
}
const checkPeekGuards = (log, screen, project, conv, elapsedMs) => {
  assertTrustedScreen(screen, log, conv);
  assertConvFound(log, cleanPeekScreen(screen), conv);
  matchProjectOrAbort(log, project, conv);
  const fatal = detectFatalMarker(log, elapsedMs);
  if (fatal !== null) abort(fatal.code, fatal.message, 1, { conversation: conv });
};
const assertSpawnOk = (proc) => {
  const err = proc.getSpawnError();
  if (err !== null) abort("pty_unavailable", `Failed to start python3 PTY shim: ${err.message}`);
};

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
    abort("pty_unavailable", "python3 with stdlib pty module is required.");
  }
  let version;
  try {
    version = execText("agy", ["--version"]);
  } catch (error) {
    const missing = error?.code === "ENOENT";
    abort(
      missing ? "cli_missing" : "cli_error",
      missing ? "agy CLI not found on PATH." : "Failed to read agy version.",
    );
  }
  let signedIn = false;
  try {
    const status = execText("agy", ["login", "--status"]);
    signedIn = /^\s*signed in\b/im.test(status) && !/\bnot\s+signed\s+in\b/i.test(status);
  } catch {}
  if (!signedIn)
    abort("auth_required", "Antigravity CLI is not signed in. Run `agy login`.", 1, {
      version,
      signedIn,
    });
  emit({ ok: true, version, signedIn: true });
}

let interruptedSignal = null;
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => (interruptedSignal = sig));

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
  const { tmpDir, workDir, settingsPath, logFile } = allocateWorkspace();
  const agyArgv = [
    "agy",
    "--remote-agent",
    "--settings",
    settingsPath,
    `--project=${project}`,
    `--model=${model}`,
    ...(effort === undefined ? [] : [`--effort=${effort}`]),
    `--log-file=${logFile}`,
    "-i",
    prompt,
  ];
  let [proc, projectName, projectId, conversation, uvmId, uvmStartedAt, uvmLogOffset] = [
    null,
    null,
    null,
    null,
    null,
    null,
    0,
  ];
  const startedAt = performance.now();

  try {
    proc = spawnPty(agyArgv, workDir);
    while (true) {
      if (interruptedSignal !== null) {
        abort("interrupted", `Received ${interruptedSignal} before ACE uVM settled.`, 1, {
          conversation,
        });
      }
      const elapsedMs = performance.now() - startedAt;
      const log = readLog(logFile);
      const convMatch = CREATED_CONV_RE.exec(log);
      if (convMatch !== null) conversation = convMatch[1];
      assertTrustedScreen(proc.getScreen(), log, conversation, conversation !== null);
      const fatal = detectFatalMarker(log, elapsedMs);
      if (fatal !== null) abort(fatal.code, fatal.message, 1, { conversation });
      const matched = matchProjectOrAbort(log, project, conversation);
      if (matched !== null) ({ name: projectName, id: projectId } = matched);
      const uvmMatch = uvmId === null ? UVM_STARTING_RE.exec(log) : null;
      if (uvmMatch !== null) {
        uvmId = uvmMatch[1];
        uvmStartedAt = performance.now();
        uvmLogOffset = Math.max(0, log.indexOf(uvmMatch[0]));
      }
      if (uvmId !== null && uvmStartedAt !== null) {
        const settled =
          CLOUD_SUMMARIES_RE.test(log.slice(uvmLogOffset)) ||
          performance.now() - uvmStartedAt >= UVM_SETTLE_MS;
        if (settled) {
          if (conversation === null || !UUID_RE.test(conversation)) {
            abort("missing_conversation", "ACE uVM started without a valid conversation UUID.");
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
      assertSpawnOk(proc);
      if (proc.isExited()) {
        const fatal = detectFatalMarker(`${log}\n${proc.getStderr()}`, elapsedMs);
        if (fatal !== null) abort(fatal.code, fatal.message, 1, { conversation });
        const code = proc.getExitCode() ?? "unknown";
        abort("process_exited", `agy exited with code ${code} before ACE uVM settled.`, 1, {
          conversation,
        });
      }
      if (elapsedMs >= timeoutMs) {
        abort("provisioning_timeout", "Timed out waiting for ACE uVM checkpoint.", 1, {
          conversation,
        });
      }
      await sleep(POLL_MS);
    }
  } finally {
    if (proc !== null) await proc.stop();
    NodeFS.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const peekStateFromText = (text) => {
  const s = text
    .split("\n")
    .filter((l) => !/Ignoring IDLE update|Singleflight refresh failed/i.test(l))
    .join("\n");
  if (/\bIDLE\b/.test(s)) return "idle";
  if (/\bWAITING\b/.test(s)) return "waiting";
  return /\bRUNNING\b/.test(s) ? "running" : /\bERROR\b/.test(s) ? "error" : "unknown";
};
const buildPeekResult = (conversation, finalScreen, finalLog) => {
  const [screen, log] = [cleanPeekScreen(finalScreen), summarizePeekLog(finalLog)];
  const text = screen || log;
  const raw = peekStateFromText(text);
  const warming = /Warming up the remote environment|cloudproxy: starting on ACE uVM/i.test(log);
  const state = raw === "unknown" && !screen && warming ? "running" : raw;
  return {
    ok: true,
    conversation,
    state,
    summary: truncateTailUtf8(text || "(no output captured)", MAX_SUMMARY_BYTES),
    untrusted: true,
  };
};

async function handlePeek(flags) {
  const project = requireProject(flags);
  const conversation = requireFlag(flags, "conversation", UUID_RE, "RFC-4122 UUID");
  const waitMs = parseSeconds(flags, "wait", DEFAULT_PEEK_WAIT_S, MAX_PEEK_WAIT_S);
  const { tmpDir, workDir, settingsPath, logFile } = allocateWorkspace();
  let proc = null;
  const startedAt = performance.now();
  try {
    proc = spawnPty(
      [
        "agy",
        "--remote-agent",
        "--settings",
        settingsPath,
        `--project=${project}`,
        `--conversation=${conversation}`,
        `--log-file=${logFile}`,
      ],
      workDir,
    );
    while (true) {
      if (interruptedSignal !== null) {
        abort("interrupted", `Received ${interruptedSignal} during peek.`, 1, { conversation });
      }
      const elapsedMs = performance.now() - startedAt;
      const [log, screen] = [readLog(logFile), proc.getScreen()];
      checkPeekGuards(log, screen, project, conversation, elapsedMs);
      assertSpawnOk(proc);
      if (proc.isExited() || elapsedMs >= waitMs) {
        const [finalLog, finalScreen] = [stripAnsi(readLog(logFile)), proc.getScreen()];
        const errLog = proc.isExited() ? `${finalLog}\n${proc.getStderr()}` : finalLog;
        checkPeekGuards(errLog, finalScreen, project, conversation, elapsedMs);
        if (proc.isExited() && proc.getExitCode() !== 0) {
          const code = proc.getExitCode() ?? "unknown";
          abort("process_exited", `agy exited with code ${code} during peek.`, 1, { conversation });
        }
        emit(buildPeekResult(conversation, finalScreen, finalLog));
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
  const handler = command && Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : null;
  if (!handler) {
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
