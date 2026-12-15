#!/usr/bin/env node
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export const DEFERRED_EXIT = 75;
const TAIL_CHARS = 32_000;
const KNOWN_CHECKS = ["coverage", "crap", "mutation", "acceptance"];

/** A line with no value is left out. */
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
    const hits = lcov.get(fn.path);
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

const sameFile = (path, reported) => path === reported || path.endsWith(`/${reported}`);

/** The Survived and NoCoverage mutants inside a changed function, from a mutation-testing-report-schema report. */
export function survivingMutants(report, functions, root) {
  const lines = [];
  for (const [file, { mutants }] of Object.entries(report.files ?? {})) {
    const reported = relative(root, file);
    for (const mutant of mutants) {
      if (mutant.status !== "Survived" && mutant.status !== "NoCoverage") continue;
      const line = mutant.location.start.line;
      const fn = functions.find(
        (entry) => sameFile(entry.path, reported) && line >= entry.start && line <= entry.end,
      );
      if (fn === undefined) continue;
      const change = (mutant.replacement ?? "").replaceAll(/\s+/g, " ").slice(0, 80);
      lines.push(`${mutant.status} ${fn.path}:${line} ${mutant.mutatorName} ${change}`.trim());
    }
  }
  return lines;
}

export const readOr = (path, fallback) => {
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
export function takeLock(path, bootId = readOr("/proc/sys/kernel/random/boot_id", "").trim()) {
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      NodeFS.writeFileSync(path, `${process.pid} ${bootId}`, { flag: "wx" });
      return () => NodeFS.rmSync(path, { force: true });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      // A PID from before a reboot can belong to another process now, so it counts only on the same boot.
      const [pid, boot = ""] = NodeFS.readFileSync(path, "utf8").split(" ");
      const holder = Number(pid);
      if (boot.trim() === bootId && Number.isInteger(holder) && holder > 0 && alive(holder)) {
        return null;
      }
      NodeFS.rmSync(path, { force: true });
    }
  }
  return null;
}

export function spawn(command, args, options = {}) {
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

export function writeWhole(path, text) {
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  // Written whole at the end, so a run cut short never leaves a file whose exit lines all pass.
  NodeFS.writeFileSync(`${path}.tmp`, text);
  NodeFS.renameSync(`${path}.tmp`, path);
}

const USAGE =
  "Usage: node <board folder>/bin/quality.mjs <ticket key> <evidence folder> --base <ref> --checks coverage,crap,mutation,acceptance [--cheap]";

export function usage(message, line = USAGE) {
  console.error(message);
  console.error(line);
  process.exit(1);
}

/** The ticket key, its evidence folder, and the flags after them. The folder must be named for the key. */
export function ticketArgs([key, evidence, ...rest], line = USAGE) {
  if (!/^[A-Za-z][\w-]*$/.test(key ?? "") || NodePath.basename(evidence ?? "") !== key) {
    usage(
      "The second argument must be the ticket's evidence folder, named for the ticket key.",
      line,
    );
  }
  const flag = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
  return { key, evidence: NodePath.resolve(evidence), rest, flag };
}

function parseArgs(argv) {
  const { key, evidence, rest, flag } = ticketArgs(argv);
  const baseRef = flag("--base");
  const checks = (flag("--checks") ?? "")
    .split(",")
    .filter((check) => check !== "" && !(check === "mutation" && rest.includes("--cheap")));
  if (baseRef === undefined || checks.length === 0) usage("Name --base and --checks.");
  const unknown = checks.filter((check) => !KNOWN_CHECKS.includes(check));
  if (unknown.length > 0) usage(`Unknown checks: ${unknown.join(", ")}`);
  return { key, evidence, baseRef, checks };
}

export const git = (args) => spawn("git", args).stdout.trim();

export function readConfig() {
  const boardDir = NodePath.dirname(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)));
  return parseConfig(readOr(NodePath.join(boardDir, "quality.md"), ""));
}

function stepRunner(config, root, env) {
  const blocks = [];
  const exits = [];
  let dirty = false;
  const run = (name, configKey, planted = []) => {
    if (dirty) return { code: 1, stdout: "", output: "" };
    const command = config.get(configKey);
    if (planted.length > 0) markPlanted(planted);
    const result =
      command === undefined
        ? { code: 2, stdout: "", output: `quality.md has no ${configKey}: line` }
        : spawn(command, [], { cwd: root, env, shell: true });
    console.log(result.output);
    blocks.push(`=== ${name}: ${command ?? "missing"} ===\n${tail(result.output)}`);
    exits.push(`${name}-exit=${result.code}`);
    if (planted.length > 0) {
      const { problem, restored } = restorePlanted();
      blocks.push(`=== restore: ${name} ===\n${problem ?? `restored ${restored.join(", ")}`}`);
    }
    const left = treeChanges();
    if (left !== "") {
      dirty = true;
      blocks.push(`=== tree: ${name} left the worktree dirty ===\n${left}`);
      exits.push("tree-exit=1");
    }
    return result;
  };
  return { run, blocks, exits };
}

function measure({ checks, ranges, sources, root, steps, scratch }) {
  if (
    sources.length === 0 ||
    !["coverage", "crap", "mutation"].some((check) => checks.includes(check))
  ) {
    return { scored: [], survivors: [] };
  }
  const functions = parseLizard(steps.run("complexity", "Complexity").stdout, root);
  const covered = checks.includes("coverage") || checks.includes("crap");
  if (covered) steps.run("coverage", "Coverage");
  const lcov = covered
    ? parseLcov(readOr(NodePath.join(scratch, "lcov.info"), ""), root)
    : new Map();
  const changed = scoreFunctions(functions, ranges, lcov);
  let survivors = [];
  if (checks.includes("mutation")) {
    process.env.QUALITY_RANGES = changed.map((fn) => `${fn.path}:${fn.start}-${fn.end}`).join(",");
    steps.run("mutation", "Mutation", sources);
    const report = readOr(NodePath.join(scratch, "mutation.json"), "{}");
    survivors = survivingMutants(JSON.parse(report), changed, root);
  }
  return { scored: covered ? changed : [], survivors };
}

function acceptanceEdits({ key, base, root, config, steps }) {
  steps.run("acceptance", "Acceptance");
  const folder = config.get("Acceptance folder");
  if (folder === undefined) {
    steps.blocks.push(
      "=== acceptance-edited: missing ===\nquality.md has no Acceptance folder: line",
    );
    steps.exits.push("acceptance-edited-exit=2");
    return [];
  }
  const log = spawn(
    "git",
    ["log", "--format=%x00%h %s", "--name-status", `${base}..HEAD`, "--", folder],
    {
      cwd: root,
    },
  );
  return editedAcceptance(log.stdout, key);
}

/** `git status --porcelain` of `paths` (the whole tree when empty) from the root, empty only when clean. */
export function treeChanges(paths = []) {
  const result = spawn("git", ["status", "--porcelain", "--", ...paths], {
    cwd: git(["rev-parse", "--show-toplevel"]),
  });
  // A failed status, such as a damaged index, counts as a change so every check fails closed.
  return result.code === 0
    ? result.stdout.trim()
    : `git status failed: ${result.output.trim() || `exit ${result.code}`}`;
}

// `.git` is a file in a worktree, so the marker's path comes from git.
export const mutantMarker = () =>
  NodePath.resolve(git(["rev-parse", "--git-path", "quality-mutant"]));

/** Records, before a run changes them, the files it will plant changes in and the HEAD they belong to. */
export const markPlanted = (paths) =>
  NodeFS.writeFileSync(mutantMarker(), `${git(["rev-parse", "HEAD"])}\n${paths.join("\n")}\n`);

/**
 * Puts back the files a run marked, and any mode it dropped, when HEAD has not moved. A moved HEAD
 * may hold a planted mutant in a commit, so it restores nothing and returns why.
 */
export function restorePlanted({ save = false } = {}) {
  const marker = mutantMarker();
  const text = readOr(marker, null);
  if (text === null) return { problem: null, restored: [] };
  const [sha = "", ...paths] = text.trim().split("\n");
  const head = git(["rev-parse", "HEAD"]);
  if (head !== sha) {
    const commits = git(["log", "--format=%h %s", `${sha}..HEAD`])
      .split("\n")
      .join("; ");
    return {
      problem: `HEAD moved from ${sha.slice(0, 7)} while ${paths.join(", ")} held a planted change; check ${commits || head.slice(0, 7)} for it. Once no commit holds it, restore those files and delete ${marker} to clear this`,
      restored: [],
    };
  }
  const root = git(["rev-parse", "--show-toplevel"]);
  const failed = (step, output) => ({
    problem: `restoring ${paths.join(", ")} failed at ${step}: ${output.trim().split("\n")[0]}. The marker at ${marker} stays`,
    restored: [],
  });
  const missing = paths.find(
    (path) => spawn("git", ["cat-file", "-e", `HEAD:${path}`], { cwd: root }).code !== 0,
  );
  if (missing !== undefined) return failed("HEAD", `${missing} is not in HEAD`);
  let saved = null;
  // Index and tree both, since a staged mutant can sit under a working file already back at HEAD.
  const differs = treeChanges(paths) !== "";
  if (differs) {
    if (save) {
      // A killed run's file may since hold the builder's own edit, so it is saved before the checkout.
      const message = `quality-mutant ${sha.slice(0, 7)}`;
      const created = spawn("git", ["stash", "create", message], { cwd: root });
      const commit = created.stdout.trim();
      if (created.code !== 0 || commit === "") return failed("git stash create", created.output);
      const stored = spawn("git", ["stash", "store", "-q", "-m", message, commit], { cwd: root });
      if (stored.code !== 0) return failed("git stash store", stored.output);
      saved = `git checkout ${commit.slice(0, 12)} -- ${paths.join(" ")}`;
    }
    const checkout = spawn("git", ["checkout", "HEAD", "--", ...paths], { cwd: root });
    if (checkout.code !== 0) return failed("git checkout", checkout.output);
  }
  // A mutation tool that rewrites files in place can drop +x, and a mode-only change loses no content.
  const modes = spawn("git", ["diff", "HEAD", "--numstat"], { cwd: root })
    .stdout.split("\n")
    .filter((line) => line.startsWith("0\t0\t"))
    .map((line) => line.slice(4));
  if (modes.length > 0) {
    const checkout = spawn("git", ["checkout", "HEAD", "--", ...modes], { cwd: root });
    if (checkout.code !== 0) return failed("git checkout of modes", checkout.output);
  }
  const left = treeChanges(paths);
  if (left !== "") return failed("the check after it", `git status still shows ${left}`);
  NodeFS.rmSync(marker);
  return { problem: null, restored: [...paths, ...modes], saved };
}

/** Waits out an emulator or another heavy run through `defer`, then, holding the lock, restores what a killed run planted and refuses a dirty tree. Returns the lock's release. */
export function startHeavyRun(defer, refuse) {
  const emulator = emulatorUp();
  if (emulator !== null) defer(`an emulator is up: ${emulator}`);
  const release = takeLock(NodePath.join(NodeOS.homedir(), ".agent-board", "heavy.lock"));
  if (release === null) defer("another heavy run holds ~/.agent-board/heavy.lock");
  // Only after the lock, so a live run's marker is never taken for a killed one.
  const { problem, restored, saved } = restorePlanted({ save: true });
  if (problem !== null) {
    release();
    refuse(problem);
  }
  if (restored.length > 0) {
    console.log(
      `restored ${restored.join(", ")}, which a killed run left changed${saved ? `. Their content before the restore is saved in the stash list: ${saved}` : ""}`,
    );
  }
  if (treeChanges() !== "") {
    release();
    usage(
      "The worktree has uncommitted changes of your own. Commit or stash them, since the run is recorded against HEAD.",
    );
  }
  return release;
}

export const exitDeferred = (output, text, code = DEFERRED_EXIT) => {
  writeWhole(output, text);
  console.log(text);
  process.exit(code);
};

export function changedSources(config, base, root) {
  const diff = spawn("git", ["diff", "-U0", "--no-renames", "--diff-filter=AM", base, "HEAD"], {
    cwd: root,
  });
  const ranges = changedRanges(diff.stdout);
  const tests = (config.get("Tests") ?? "")
    .split(",")
    .map((glob) => glob.trim())
    .filter(Boolean);
  const sources = [...ranges.keys()].filter(
    (path) => !tests.some((glob) => NodePath.matchesGlob(path, glob)),
  );
  return { ranges, sources };
}

function main(argv) {
  const { key, evidence, baseRef, checks } = parseArgs(argv);
  const root = git(["rev-parse", "--show-toplevel"]);
  const sha = git(["rev-parse", "HEAD"]);
  const output = NodePath.resolve(evidence, "quality.txt");
  const release = startHeavyRun(
    (reason) => exitDeferred(output, `${sha}\ndeferred: ${reason}\n`),
    (problem) => exitDeferred(output, `${sha}\ndeferred: ${problem}\n`, 1),
  );
  const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "quality-"));
  try {
    const config = readConfig();
    const base = git(["merge-base", "HEAD", baseRef]);
    const { ranges, sources } = changedSources(config, base, root);
    Object.assign(process.env, {
      QUALITY_FILES: sources.join(" "),
      QUALITY_OUT: scratch,
      QUALITY_STATE: NodePath.resolve(evidence),
    });
    const steps = stepRunner(config, root, process.env);
    const { scored, survivors } = measure({ checks, ranges, sources, root, steps, scratch });
    const edited = checks.includes("acceptance")
      ? acceptanceEdits({ key, base, root, config, steps })
      : [];
    const lines = [
      sha,
      `Base: ${base}`,
      `Checks: ${checks.join(" ")}`,
      ...scored.map(
        (fn) =>
          `fn ${fn.path}:${fn.start}-${fn.end} ${fn.name.replaceAll(" ", "_")} cc=${fn.cc} cov=${fn.cov.toFixed(2)}`,
      ),
      ...survivors.map((line) => `mutant ${line}`),
      ...edited.map((commit) => `acceptance-edited ${commit}`),
      ...steps.exits,
    ];
    // The board polls quality.txt over the socket, so each step's output goes in quality.log beside it.
    writeWhole(
      NodePath.join(NodePath.dirname(output), "quality.log"),
      `${steps.blocks.join("\n")}\n`,
    );
    writeWhole(output, `${lines.join("\n")}\n`);
    console.log(`wrote ${output}`);
    process.exitCode = steps.exits.every((line) => line.endsWith("=0")) ? 0 : 1;
  } finally {
    NodeFS.rmSync(scratch, { recursive: true, force: true });
    release();
  }
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
