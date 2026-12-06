#!/usr/bin/env node
// Measures the functions a branch changes and writes quality.txt; the board owns the rules.
// The board writes it to <board folder>/bin/ and keeps the project's commands in <board folder>/quality.md.
// Usage, from the builder's worktree: node <board folder>/bin/quality.mjs <ticket key> <evidence folder>
//   --base <ref> --checks coverage,crap,acceptance
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export const DEFERRED_EXIT = 75;
const TAIL_CHARS = 32_000;
const KNOWN_CHECKS = ["coverage", "crap", "acceptance"];

/** The `<Key>: <value>` lines of quality.md, by key. A line with no value is left out. */
export function parseConfig(text) {
  const config = new Map();
  for (const match of text.matchAll(/^([A-Z][\w ]*):[ \t]*(\S.*?)\s*$/gm)) {
    config.set(match[1], match[2]);
  }
  return config;
}

/** The added or changed line ranges per file, in HEAD's numbering, from `git diff -U0`. */
export function changedRanges(diff) {
  const ranges = new Map();
  let file = null;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      file = line === "+++ /dev/null" ? null : line.slice(6);
      if (file !== null && !ranges.has(file)) ranges.set(file, []);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk === null || file === null) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    if (count > 0) ranges.get(file).push([start, start + count - 1]);
  }
  return ranges;
}

function csvFields(line) {
  const fields = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted && char === '"' && line[index + 1] === '"') {
      field += '"';
      index += 1;
    } else if (char === '"') quoted = !quoted;
    else if (char === "," && !quoted) {
      fields.push(field);
      field = "";
    } else field += char;
  }
  fields.push(field);
  return fields;
}

/** Every function in lizard's `--csv` output: NLOC, CCN, tokens, params, length, location, file, name, long name, start, end. */
export function parseLizard(csv, root) {
  return csv
    .split(/\r?\n/)
    .map(csvFields)
    .filter((fields) => fields.length >= 11 && /^\d+$/.test(fields[1]))
    .map((fields) => ({
      path: relative(root, fields[6]),
      name: fields[7],
      cc: Number(fields[1]),
      start: Number(fields[9]),
      end: Number(fields[10]),
    }));
}

/** Each file's line hits from an LCOV tracefile's `SF` and `DA` records. */
export function parseLcov(text, root) {
  const files = new Map();
  let hits = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("SF:")) {
      hits = new Map();
      files.set(relative(root, line.slice(3)), hits);
    } else if (line.startsWith("DA:") && hits !== null) {
      const [lineNumber, count] = line.slice(3).split(",");
      hits.set(Number(lineNumber), (hits.get(Number(lineNumber)) ?? 0) + Number(count));
    }
  }
  return files;
}

const relative = (root, path) =>
  (NodePath.isAbsolute(path) ? NodePath.relative(root, path) : NodePath.normalize(path)).replaceAll(
    "\\",
    "/",
  );

/**
 * The functions that overlap a changed range, each with its line coverage. A file LCOV lacks counts
 * as 0, because no test loaded it. A function with no executable lines is left out.
 */
export function scoreFunctions(functions, ranges, lcov) {
  const scored = [];
  for (const fn of functions) {
    const changed = (ranges.get(fn.path) ?? []).some(
      ([from, to]) => from <= fn.end && to >= fn.start,
    );
    if (!changed) continue;
    const hits = lcov?.get(fn.path);
    if (hits === undefined) {
      scored.push({ ...fn, cov: 0 });
      continue;
    }
    const lines = [...hits].filter(([line]) => line >= fn.start && line <= fn.end);
    if (lines.length === 0) continue;
    scored.push({ ...fn, cov: lines.filter(([, count]) => count > 0).length / lines.length });
  }
  return scored;
}

/**
 * The commits that change a saved acceptance test outside its own `test(acceptance): <key>` commit.
 * `log` is `git log --format=%x00%h %s --name-status`, newest first.
 */
export function editedAcceptance(log, key) {
  const edited = [];
  for (const entry of log.split("\0").filter((part) => part.trim() !== "")) {
    const [header, ...changes] = entry.split("\n").filter((line) => line.trim() !== "");
    const own = header.slice(header.indexOf(" ") + 1) === `test(acceptance): ${key}`;
    const foreign = changes.some((change) => {
      const path = change.split("\t").at(-1) ?? "";
      return !own || !NodePath.posix.basename(path).startsWith(`${key}-`);
    });
    if (foreign) edited.push(header);
  }
  return edited;
}

const readOr = (path, fallback) => {
  try {
    return NodeFS.readFileSync(path, "utf8");
  } catch {
    return fallback;
  }
};

// `adb devices` starts a server when none listens, and that start can hang, so Linux adb is asked only when one listens on 5037.
const adbListening = (procDir) =>
  ["net/tcp", "net/tcp6"].some((file) =>
    /^\s*\d+: [0-9A-F]+:13AD [0-9A-F]+:0000 0A /m.test(readOr(NodePath.join(procDir, file), "")),
  );

/** What makes a heavy run wait: a booted Android device or emulator, or an emulator process. Null when none. */
export function emulatorUp(run = spawn, procDir = "/proc") {
  const adbs = adbListening(procDir) ? ["adb", "adb.exe"] : ["adb.exe"];
  for (const adb of adbs) {
    const result = run(adb, ["devices"], { timeout: 5_000 });
    const device = result.stdout
      .split("\n")
      .slice(1)
      .find((line) => /\tdevice\s*$/.test(line));
    if (device !== undefined) return `${adb} lists ${device.split("\t")[0]}`;
  }
  let pids = [];
  try {
    pids = NodeFS.readdirSync(procDir).filter((name) => /^\d+$/.test(name));
  } catch {
    return null;
  }
  for (const pid of pids) {
    const comm = readOr(NodePath.join(procDir, pid, "comm"), "").trim();
    if (/^(qemu-system|emulator)/.test(comm)) return `${comm} is running (pid ${pid})`;
  }
  return null;
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

/** Takes the machine's heavy-job lock, replacing one whose holder died. Returns the release, or null when a live run holds it. */
export function takeLock(path) {
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      NodeFS.writeFileSync(path, String(process.pid), { flag: "wx" });
      return () => NodeFS.rmSync(path, { force: true });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const holder = Number(NodeFS.readFileSync(path, "utf8"));
      if (Number.isInteger(holder) && holder > 0 && alive(holder)) return null;
      NodeFS.rmSync(path, { force: true });
    }
  }
  return null;
}

function spawn(command, args, options = {}) {
  const result = NodeChildProcess.spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    ...options,
  });
  return {
    code: result.status ?? 1,
    stdout: result.stdout ?? "",
    output: [result.stdout, result.stderr, result.error?.message ?? ""].filter(Boolean).join("\n"),
  };
}

const tail = (text) =>
  text.length > TAIL_CHARS
    ? `[${text.length - TAIL_CHARS} characters cut]\n${text.slice(-TAIL_CHARS)}`
    : text;

function writeWhole(path, text) {
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  // Written whole at the end, so a run cut short never leaves a file whose exit lines all pass.
  NodeFS.writeFileSync(`${path}.tmp`, text);
  NodeFS.renameSync(`${path}.tmp`, path);
}

function usage(message) {
  console.error(message);
  console.error(
    "Usage: node <board folder>/bin/quality.mjs <ticket key> <evidence folder> --base <ref> --checks coverage,crap,acceptance",
  );
  process.exit(1);
}

function main(argv) {
  const [key, evidence, ...rest] = argv;
  if (!/^[A-Za-z][\w-]*$/.test(key ?? "") || NodePath.basename(evidence ?? "") !== key) {
    usage("The second argument must be the ticket's evidence folder, named for the ticket key.");
  }
  const flag = (name) => rest[rest.indexOf(name) + 1];
  const baseRef = rest.includes("--base") ? flag("--base") : undefined;
  const checks = (rest.includes("--checks") ? flag("--checks") : "").split(",").filter(Boolean);
  if (baseRef === undefined || checks.length === 0) usage("Name --base and --checks.");
  const unknown = checks.filter((check) => !KNOWN_CHECKS.includes(check));
  if (unknown.length > 0) usage(`Unknown checks: ${unknown.join(", ")}`);

  const git = (args) => spawn("git", args).stdout.trim();
  const root = git(["rev-parse", "--show-toplevel"]);
  const sha = git(["rev-parse", "HEAD"]);
  // The file vouches for HEAD, so uncommitted edits would make it vouch for code HEAD lacks.
  if (git(["status", "--porcelain"]) !== "")
    usage("Commit your changes first, since the run is recorded against HEAD.");
  const output = NodePath.resolve(evidence, "quality.txt");
  const defer = (reason) => {
    writeWhole(output, `${sha}\ndeferred: ${reason}\n`);
    console.log(`deferred: ${reason}`);
    process.exit(DEFERRED_EXIT);
  };
  const emulator = emulatorUp();
  if (emulator !== null) defer(`an emulator is up: ${emulator}`);
  const release = takeLock(NodePath.join(NodeOS.homedir(), ".agent-board", "heavy.lock"));
  if (release === null) defer("another heavy run holds ~/.agent-board/heavy.lock");

  try {
    const boardDir = NodePath.dirname(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)));
    const configText = NodeFS.existsSync(NodePath.join(boardDir, "quality.md"))
      ? NodeFS.readFileSync(NodePath.join(boardDir, "quality.md"), "utf8")
      : "";
    const config = parseConfig(configText);
    const base = git(["merge-base", "HEAD", baseRef]);
    const ranges = changedRanges(
      spawn("git", ["diff", "-U0", "--no-renames", "--diff-filter=AM", base, "HEAD"], { cwd: root })
        .stdout,
    );
    const tests = (config.get("Tests") ?? "")
      .split(",")
      .map((glob) => glob.trim())
      .filter(Boolean);
    const sources = [...ranges.keys()].filter(
      (path) => !tests.some((glob) => NodePath.matchesGlob(path, glob)),
    );
    const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "quality-"));
    const env = {
      ...process.env,
      QUALITY_FILES: sources.join(" "),
      QUALITY_OUT: scratch,
      QUALITY_STATE: NodePath.resolve(evidence),
    };
    const blocks = [];
    const exits = [];
    const step = (name, configKey) => {
      const command = config.get(configKey);
      const result =
        command === undefined
          ? { code: 2, stdout: "", output: `quality.md has no ${configKey}: line` }
          : spawn(command, [], { cwd: root, env, shell: true });
      console.log(result.output);
      blocks.push(`=== ${name}: ${command ?? "missing"} ===\n${tail(result.output)}`);
      exits.push(`${name}-exit=${result.code}`);
      return result;
    };

    let scored = [];
    try {
      const measured = checks.includes("coverage") || checks.includes("crap");
      if (measured && sources.length > 0) {
        const functions = parseLizard(step("complexity", "Complexity").stdout, root);
        step("coverage", "Coverage");
        const lcovPath = NodePath.join(scratch, "lcov.info");
        const lcov = NodeFS.existsSync(lcovPath)
          ? parseLcov(NodeFS.readFileSync(lcovPath, "utf8"), root)
          : new Map();
        scored = scoreFunctions(functions, ranges, lcov);
      }
    } finally {
      NodeFS.rmSync(scratch, { recursive: true, force: true });
    }

    let edited = [];
    if (checks.includes("acceptance")) {
      step("acceptance", "Acceptance");
      const folder = config.get("Acceptance folder");
      if (folder === undefined) {
        blocks.push(
          "=== acceptance-edited: missing ===\nquality.md has no Acceptance folder: line",
        );
        exits.push("acceptance-edited-exit=2");
      } else {
        const log = spawn(
          "git",
          ["log", "--format=%x00%h %s", "--name-status", `${base}..HEAD`, "--", folder],
          { cwd: root },
        );
        edited = editedAcceptance(log.stdout, key);
      }
    }

    const lines = [
      sha,
      `Base: ${base}`,
      `Checks: ${checks.join(" ")}`,
      ...scored.map(
        (fn) =>
          `fn ${fn.path}:${fn.start}-${fn.end} ${fn.name.replaceAll(" ", "_")} cc=${fn.cc} cov=${fn.cov.toFixed(2)}`,
      ),
      ...edited.map((commit) => `acceptance-edited ${commit}`),
      ...blocks,
      ...exits,
    ];
    writeWhole(output, `${lines.join("\n")}\n`);
    console.log(`wrote ${output}`);
    process.exitCode = exits.every((line) => line.endsWith("=0")) ? 0 : 1;
  } finally {
    release();
  }
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
