#!/usr/bin/env node
// Merges upstream T3 into a branch off origin/main, then reports the fixes, copied files and conflicts.
// merge [--branch <name>] [--from <ref>]: exit 3 on conflicts; commit the fix with one "<path>: <how>" line per path.
// report --out <file>: runs the board's checks, writes the report, exit 1 when a check fails.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import { addUpstreamRemote, GATES } from "./gates.mjs";

const MIRRORS_FILE = NodeURL.fileURLToPath(new URL("upstream-mirrors.json", import.meta.url));
const UPSTREAM = "upstream/main";
const CONFLICTS_EXIT = 3;
const BASELINE_FILE = "standards/dependency-baseline.json";

const PROVIDERS = ["codex", "claude", "cursor", "grok", "opencode", "antigravity", "kiro", "pi"];
/** The first row a fix matches names its kind. */
const FIX_KINDS = [
  {
    kind: "provider",
    scopes: [
      ...PROVIDERS,
      "muse",
      "muse-code",
      "fx",
      "acp",
      "acp-registry",
      "provider",
      "providers",
    ],
    paths: ["apps/server/src/provider/", "apps/server/src/orchestration-v2/Adapters/"],
    // Capitalised, so the text cursor and similar words do not count as providers.
    subject: /\b(?:Codex|Claude|Cursor|Grok|OpenCode|Antigravity|Kiro|[Pp]roviders?)\b/,
  },
  { kind: "model", scopes: ["model", "models"], paths: [], subject: /\bmodels?\b/i },
  { kind: "cli", scopes: ["cli"], paths: ["apps/server/src/cli/"], subject: /\bCLI\b/ },
];

/** Parses `git log --format=%x1e%H%x1f%s --name-status`. */
export function parseLog(text) {
  return text
    .split("\x1e")
    .filter((chunk) => chunk.trim() !== "")
    .map((chunk) => {
      const [head, ...lines] = chunk.split("\n");
      const [sha, subject] = head.split("\x1f");
      const files = lines
        .filter((line) => line.trim() !== "")
        .map((line) => {
          const [status, first, second] = line.split("\t");
          return second === undefined
            ? { status: status[0], path: first }
            : { status: status[0], path: second, from: first };
        });
      return { sha, subject, files };
    });
}

export function fixKind({ subject, files }) {
  const match = /^(fix|perf)(?:\(([^)]*)\))?!?:\s*(.*)$/.exec(subject);
  if (!match) return undefined;
  const scopes = (match[2] ?? "").split(",").map((scope) => scope.trim());
  const row = FIX_KINDS.find(
    (kind) =>
      scopes.some((scope) => kind.scopes.includes(scope)) ||
      files.some((file) => kind.paths.some((prefix) => file.path.startsWith(prefix))) ||
      kind.subject.test(match[3]),
  );
  return row?.kind;
}

/** Upstream's import violations from a depcruise baseline, so the board's own still fail the deps gate. */
export const upstreamViolations = (baseline) =>
  baseline.filter((violation) => !JSON.stringify(violation).includes("apps/board/"));

const covers = (source, path) => (source.endsWith("/") ? path.startsWith(source) : path === source);

export function mirrorChanges(mirrors, commits) {
  return mirrors.flatMap(({ board, t3 }) => {
    const sources = t3.flatMap((source) => {
      const changes = commits.flatMap((commit) =>
        commit.files
          .filter((file) => covers(source, file.path) || (file.from && covers(source, file.from)))
          .map((file) => ({ sha: commit.sha, subject: commit.subject, ...file })),
      );
      return changes.length === 0 ? [] : [{ source, changes }];
    });
    return sources.length === 0 ? [] : [{ board, sources }];
  });
}

export function resolution({ merged, board, upstream }) {
  if (merged === undefined) return "deleted";
  if (merged === upstream) return "upstream";
  if (merged === board) return "board";
  return "combined";
}

export function resolutionNotes(message) {
  const notes = new Map();
  for (const line of message.split("\n")) {
    const note = /^(\S+): (.+)$/.exec(line.trim());
    if (note) notes.set(note[1], note[2]);
  }
  return notes;
}

const short = (sha) => sha.slice(0, 10);
const RESOLUTION_LABEL = {
  upstream: "took upstream",
  board: "kept the board's",
  combined: "combined both",
  deleted: "deleted",
};
const STATUS_LABEL = { A: "added", M: "changed", D: "deleted", R: "renamed" };

export function renderReport({
  date,
  branch,
  head,
  merge,
  board,
  upstream,
  base,
  commits,
  conflicts,
  checks,
  mirrors,
}) {
  const fixes = Object.groupBy(commits, (commit) => fixKind(commit) ?? "other");
  const changed = mirrorChanges(mirrors, commits);
  const lines = [
    `# Upstream sync ${date}`,
    "",
    `- Branch \`${branch}\` at \`${short(head)}\`.`,
    `- Sync merge \`${short(merge)}\`, board parent \`${short(board)}\`, upstream parent \`${short(upstream)}\`, merge base \`${short(base)}\`.`,
    `- ${commits.length} upstream commits merged.`,
    ...FIX_KINDS.map(({ kind }) => `- ${fixes[kind]?.length ?? 0} ${kind} fixes.`),
    `- ${changed.length} copied board areas whose T3 source changed.`,
    `- ${conflicts.filter((row) => row.conflicted).length} conflicts, ${conflicts.filter((row) => !row.conflicted).length} hand fixes. ${checks.filter((check) => check.code !== 0).length} failed checks.`,
    "",
    "## Conflicts and hand fixes",
    "",
    "`pnpm-lock.yaml` is always upstream's, regenerated by `vp install` for the board's packages.",
    "",
  ];
  if (conflicts.length === 0) lines.push("None.");
  else {
    lines.push("| Path | Kind | Resolution | How |", "| --- | --- | --- | --- |");
    for (const conflict of conflicts) {
      lines.push(
        `| \`${conflict.path}\` | ${conflict.conflicted ? "conflict" : "hand fix"} | ${RESOLUTION_LABEL[conflict.resolution]} | ${conflict.note ?? "no note"} |`,
      );
    }
  }
  lines.push("", "## Checks", "", "| Check | Exit |", "| --- | --- |");
  for (const check of checks) lines.push(`| ${check.name} | ${check.code} |`);
  for (const { kind } of FIX_KINDS) {
    lines.push("", `## ${kind[0].toUpperCase()}${kind.slice(1)} fixes`, "");
    const list = fixes[kind] ?? [];
    if (list.length === 0) lines.push("None.");
    for (const commit of list) lines.push(`- ${commit.subject} (\`${short(commit.sha)}\`)`);
  }
  lines.push("", "## Copied board files to review", "");
  if (changed.length === 0) lines.push("No T3 source of a copied board file changed.");
  for (const { board: files, sources } of changed) {
    lines.push(`### ${files.map((file) => `\`apps/board/${file}\``).join(", ")}`, "");
    for (const { source, changes } of sources) {
      lines.push(`- \`${source}\``);
      for (const change of changes) {
        const moved = change.from && change.from !== change.path ? ` from \`${change.from}\`` : "";
        const path = source.endsWith("/") ? ` \`${change.path}\`` : "";
        lines.push(
          `  - ${STATUS_LABEL[change.status] ?? change.status}${path}${moved}: ${change.subject} (\`${short(change.sha)}\`)`,
        );
      }
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

const git = (...args) =>
  NodeChildProcess.execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
  }).trim();
const tryGit = (...args) => {
  try {
    return NodeChildProcess.execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined;
  }
};
const run = (command, args) =>
  NodeChildProcess.spawnSync(command, args, { stdio: "inherit" }).status ?? 1;
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

function merge(branch, from) {
  if (git("status", "--porcelain") !== "") fail("Commit or stash your changes first.");
  addUpstreamRemote(process.cwd());
  git("fetch", "--no-tags", "origin", "main");
  git("fetch", "--no-tags", "upstream", "main");
  if (tryGit("rev-parse", "--verify", `refs/heads/${branch}`))
    fail(`The branch ${branch} already exists.`);
  if (git("rev-list", "--count", `${from}..${UPSTREAM}`) === "0")
    fail(`${from} already holds ${UPSTREAM}.`);
  git("switch", "--no-track", "-c", branch, from);
  run("git", ["merge", "--no-ff", "--no-commit", UPSTREAM]);
  // A text-merged lockfile can parse yet disagree with the merged package.json files.
  git("checkout", UPSTREAM, "--", "pnpm-lock.yaml");
  // Upstream's new import cycles become known, so the deps gate keeps failing only on the board's.
  const baselineCode = run("apps/board/node_modules/.bin/depcruise-baseline", [
    "--config",
    "standards/.dependency-cruiser.cjs",
    "--output-to",
    BASELINE_FILE,
    "apps",
    "packages",
  ]);
  if (baselineCode !== 0)
    fail(
      `depcruise-baseline exited ${baselineCode}. Run git merge --abort, git switch -, git branch -D ${branch}, then vp install and retry.`,
    );
  const baseline = upstreamViolations(JSON.parse(NodeFS.readFileSync(BASELINE_FILE, "utf8")));
  NodeFS.writeFileSync(BASELINE_FILE, `${JSON.stringify(baseline, null, 2)}\n`);
  git("add", BASELINE_FILE);
  const conflicts = git("diff", "--name-only", "--diff-filter=U");
  if (conflicts !== "" || run("vp", ["install"]) !== 0) {
    console.error(
      `Resolve these paths and any vp install error, run vp install, then commit with one "<path>: <how>" line per path:\n${conflicts}`,
    );
    process.exit(CONFLICTS_EXIT);
  }
  git("add", "pnpm-lock.yaml");
  git("commit", "--no-edit");
  console.log(`Merged ${UPSTREAM} into ${branch}. Next: upstream-sync.mjs report --out <file>`);
}

function syncMerge() {
  for (const sha of git("rev-list", "--merges", "--first-parent", "origin/main..HEAD").split(
    "\n",
  )) {
    const upstream = sha && tryGit("rev-parse", `${sha}^2`);
    if (upstream && tryGit("merge-base", "--is-ancestor", upstream, UPSTREAM) !== undefined) {
      return { merge: sha, board: git("rev-parse", `${sha}^1`), upstream };
    }
  }
  return fail(`HEAD holds no merge of ${UPSTREAM} since origin/main. Run merge first.`);
}

export function conflictsOf({ merge: sha, board, upstream }) {
  const result = NodeChildProcess.spawnSync(
    "git",
    ["merge-tree", "--write-tree", "--name-only", "--no-messages", board, upstream],
    { encoding: "utf8" },
  );
  if (result.status !== 0 && result.status !== 1) fail(`git merge-tree failed: ${result.stderr}`);
  const conflicted = result.status === 1 ? result.stdout.trim().split("\n").slice(1) : [];
  const notes = resolutionNotes(git("log", "-1", "--format=%B", sha));
  const blob = (rev, path) => tryGit("rev-parse", `${rev}:${path}`);
  // Fixes vp install forced on clean paths are noted too, so they are listed beside the conflicts.
  const noted = [...notes.keys()].filter((path) =>
    [sha, board, upstream].some((rev) => blob(rev, path) !== undefined),
  );
  const paths = [...new Set([...conflicted, ...noted])];
  return paths.map((path) => ({
    path,
    conflicted: conflicted.includes(path),
    resolution: resolution({
      merged: blob(sha, path),
      board: blob(board, path),
      upstream: blob(upstream, path),
    }),
    note: notes.get(path),
  }));
}

function report(out) {
  const sync = syncMerge();
  const base = git("merge-base", sync.board, sync.upstream);
  const log = git(
    "log",
    "--no-merges",
    "--format=%x1e%H%x1f%s",
    "--name-status",
    `${base}..${sync.upstream}`,
  );
  const steps = [
    { name: "install", command: "vp", args: ["install", "--frozen-lockfile"] },
    { name: "check-changed", command: "vp", args: ["run", "check:changed"] },
    ...GATES,
  ];
  const checks = steps.map((step) => ({
    name: step.name,
    code:
      NodeChildProcess.spawnSync(step.command, step.args, {
        cwd: step.cwd,
        stdio: "inherit",
      }).status ?? 1,
  }));
  const text = renderReport({
    date: new Date().toISOString().slice(0, 10),
    branch: git("rev-parse", "--abbrev-ref", "HEAD"),
    head: git("rev-parse", "HEAD"),
    merge: sync.merge,
    board: sync.board,
    upstream: sync.upstream,
    base,
    commits: parseLog(log),
    conflicts: conflictsOf(sync),
    checks,
    mirrors: JSON.parse(NodeFS.readFileSync(MIRRORS_FILE, "utf8")),
  });
  NodeFS.mkdirSync(NodePath.dirname(NodePath.resolve(out)), { recursive: true });
  NodeFS.writeFileSync(out, text);
  console.log(`wrote ${out}`);
  process.exit(checks.every((check) => check.code === 0) ? 0 : 1);
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href) {
  const { positionals, values } = NodeUtil.parseArgs({
    allowPositionals: true,
    options: {
      branch: { type: "string", default: "t3/upstream-sync" },
      from: { type: "string", default: "origin/main" },
      out: { type: "string" },
    },
  });
  const out = values.out && NodePath.resolve(values.out);
  process.chdir(git("rev-parse", "--show-toplevel"));
  if (positionals[0] === "merge") merge(values.branch, values.from);
  else if (positionals[0] === "report" && out) report(out);
  else
    fail("Usage: upstream-sync.mjs merge [--branch <name>] [--from <ref>] | report --out <file>");
}
