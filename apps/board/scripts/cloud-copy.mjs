#!/usr/bin/env node
// Copies one cloud run's lab branch into its own folder, `artifacts/<ticket>/cloud/<run id>/`.
// Everything on the branch is untrusted: only regular files under the run layout are copied, within the limits.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_RUN_BYTES = 10 * 1024 * 1024;
export const MAX_FILES = 1000;
const MAX_LISTING_BYTES = (MAX_FILES + 1) * 8192;
const LAB_BRANCH =
  /^run\/[A-Za-z0-9._-]+\/[a-z0-9-]+\/([A-Za-z0-9-]+)\/([A-Za-z0-9][A-Za-z0-9-]{0,79})$/;
const RUN_FILES = new Set(["brief.md", "role.md", "progress.md", "report.md"]);

const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
const git = (args, options = {}) =>
  NodeChildProcess.execFileSync("git", args, {
    env: GIT_ENV,
    maxBuffer: MAX_FILE_BYTES + 1024 * 1024,
    ...options,
  });

const safePath = (path) =>
  path
    .split("/")
    .every(
      (part) => part !== "" && part !== "." && part !== ".." && part.toLowerCase() !== ".git",
    ) && !/[\\\0-\x1f]/.test(path);

/** Why an entry of the branch is not copied, or null when it is copied to the same path in the run's folder. */
function refusal(entry) {
  if (entry.type !== "blob" || !/^100(644|755)$/.test(entry.mode)) {
    return entry.mode === "120000" ? "a symlink" : "not a regular file";
  }
  return safePath(entry.path) ? null : "an unsafe path";
}

const parseListing = (text) =>
  text
    .split("\0")
    .filter(Boolean)
    .map((line) => {
      const [meta, path] = line.split("\t");
      const [mode, type, sha, size] = meta.split(/\s+/);
      return { mode, type, sha, size: Number(size), path };
    });

/** The entries under `files/`, read from one `git ls-tree` as a stream, and why the list was cut off, if it was. */
async function listEvidence(bare) {
  const child = NodeChildProcess.spawn(
    "git",
    ["-C", bare, "ls-tree", "-r", "-l", "-z", "FETCH_HEAD", "--", "files"],
    { env: GIT_ENV, stdio: ["ignore", "pipe", "pipe"] },
  );
  const closed = new Promise((resolve) => child.on("close", resolve));
  let stderr = "";
  child.stderr.on("data", (data) => (stderr += data));
  child.stdout.setEncoding("utf8");
  const lines = [];
  let rest = "";
  let bytes = 0;
  let cut = null;
  for await (const chunk of child.stdout) {
    bytes += chunk.length;
    const parts = (rest + chunk).split("\0");
    rest = parts.pop() ?? "";
    lines.push(...parts);
    cut =
      lines.length > MAX_FILES
        ? `over ${MAX_FILES} files`
        : bytes > MAX_LISTING_BYTES
          ? "a file list over 8 MB"
          : null;
    if (cut !== null) break;
  }
  if (cut !== null) child.kill();
  const code = await closed;
  if (cut === null && code !== 0) throw new Error(`git ls-tree failed: ${stderr.trim()}`);
  return { entries: parseListing(lines.slice(0, MAX_FILES).join("\0")), cut };
}

export async function copyRun(boardDir, labUrl, branch) {
  const match = LAB_BRANCH.exec(branch);
  if (match === null) throw new Error(`not a run branch: ${branch}`);
  const [, ticket, runId] = match;
  const into = NodePath.join(boardDir, "artifacts", ticket, "cloud", runId);
  const bare = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "cloud-copy-"));
  try {
    git(["init", "--bare", "-q", bare]);
    git(["-C", bare, "fetch", "--depth=1", "--no-tags", "-q", labUrl, `refs/heads/${branch}`]);
    const head = git(["-C", bare, "rev-parse", "FETCH_HEAD"], { encoding: "utf8" }).trim();
    // The run's own files are listed apart, so a full evidence folder never crowds out its report.
    const own = parseListing(
      git(["-C", bare, "ls-tree", "-l", "-z", "FETCH_HEAD", "--", ...RUN_FILES], {
        encoding: "utf8",
      }),
    );
    const evidence = await listEvidence(bare);
    const copied = [];
    const skipped = [];
    let total = 0;
    NodeFS.mkdirSync(into, { recursive: true });
    const root = NodeFS.realpathSync(into);
    for (const entry of [...own, ...evidence.entries]) {
      const why =
        refusal(entry) ??
        (entry.size > MAX_FILE_BYTES
          ? "over 2 MB"
          : total + entry.size > MAX_RUN_BYTES
            ? "the run is over 10 MB"
            : null);
      if (why !== null) {
        skipped.push({ path: entry.path, why });
        continue;
      }
      const target = NodePath.join(into, entry.path);
      try {
        NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
        const parent = NodeFS.realpathSync(NodePath.dirname(target));
        if (
          !(parent === root || parent.startsWith(`${root}${NodePath.sep}`)) ||
          NodeFS.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()
        ) {
          skipped.push({ path: entry.path, why: "it would write through a symlink" });
          continue;
        }
        NodeFS.writeFileSync(target, git(["-C", bare, "cat-file", "blob", entry.sha]));
      } catch (error) {
        skipped.push({ path: entry.path, why: `not written: ${error.code ?? error.message}` });
        continue;
      }
      total += entry.size;
      copied.push(`cloud/${runId}/${entry.path}`);
    }
    if (evidence.cut !== null) skipped.push({ path: "files/", why: evidence.cut });
    return { head, report: copied.includes(`cloud/${runId}/report.md`), copied, skipped };
  } finally {
    NodeFS.rmSync(bare, { recursive: true, force: true });
  }
}

if (process.argv[1] === NodeURL.fileURLToPath(import.meta.url)) {
  const [boardDir, labUrl, branch] = process.argv.slice(2);
  if (boardDir === undefined || labUrl === undefined || branch === undefined) {
    console.error("usage: cloud-copy.mjs <board folder> <lab url> <lab branch>");
    process.exit(2);
  }
  try {
    console.log(JSON.stringify(await copyRun(boardDir, labUrl, branch), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
