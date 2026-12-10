#!/usr/bin/env node
// Copies one cloud run's lab branch into the board's evidence folder. Everything on the branch is
// untrusted: only regular files under the run layout are copied, within the size limits.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_RUN_BYTES = 10 * 1024 * 1024;
const LAB_BRANCH =
  /^run\/[A-Za-z0-9._-]+\/[a-z0-9-]+\/([A-Za-z0-9-]+)\/([A-Za-z0-9][A-Za-z0-9-]{0,79})$/;
const RUN_FILES = new Set(["brief.md", "role.md", "progress.md", "report.md"]);

const git = (args, options = {}) =>
  NodeChildProcess.execFileSync("git", args, {
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    maxBuffer: MAX_FILE_BYTES + 1024 * 1024,
    ...options,
  });

const safePath = (path) =>
  path
    .split("/")
    .every(
      (part) => part !== "" && part !== "." && part !== ".." && part.toLowerCase() !== ".git",
    ) && !/[\\\0-\x1f]/.test(path);

/** Where an entry of the branch lands, relative to `artifacts/<ticket>/`, or why it is skipped. */
function destination(entry, runId) {
  if (entry.type !== "blob" || !/^100(644|755)$/.test(entry.mode)) {
    return { why: entry.mode === "120000" ? "a symlink" : "not a regular file" };
  }
  if (!safePath(entry.path)) return { why: "an unsafe path" };
  if (RUN_FILES.has(entry.path)) return { to: `cloud/${runId}/${entry.path}` };
  if (entry.path.startsWith("files/")) return { to: entry.path.slice("files/".length) };
  return { why: "outside brief.md, role.md, progress.md, report.md and files/" };
}

export function copyRun(boardDir, labUrl, branch) {
  const match = LAB_BRANCH.exec(branch);
  if (match === null) throw new Error(`not a run branch: ${branch}`);
  const [, ticket, runId] = match;
  const into = NodePath.join(boardDir, "artifacts", ticket);
  const bare = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "cloud-copy-"));
  try {
    git(["init", "--bare", "-q", bare]);
    git(["-C", bare, "fetch", "--depth=1", "--no-tags", "-q", labUrl, `refs/heads/${branch}`]);
    const head = git(["-C", bare, "rev-parse", "FETCH_HEAD"], { encoding: "utf8" }).trim();
    const entries = git(["-C", bare, "ls-tree", "-r", "-l", "-z", "--full-tree", "FETCH_HEAD"], {
      encoding: "utf8",
    })
      .split("\0")
      .filter(Boolean)
      .map((line) => {
        const [meta, path] = line.split("\t");
        const [mode, type, sha, size] = meta.split(/\s+/);
        return { mode, type, sha, size: Number(size), path };
      })
      // The run's own files first, so a full evidence folder never crowds out its report.
      .toSorted((a, b) => Number(!RUN_FILES.has(a.path)) - Number(!RUN_FILES.has(b.path)));
    const copied = [];
    const skipped = [];
    let total = 0;
    NodeFS.mkdirSync(into, { recursive: true });
    const root = NodeFS.realpathSync(into);
    for (const entry of entries) {
      const place = destination(entry, runId);
      if (place.why !== undefined) {
        skipped.push({ path: entry.path, why: place.why });
        continue;
      }
      if (entry.size > MAX_FILE_BYTES) {
        skipped.push({ path: entry.path, why: "over 2 MB" });
        continue;
      }
      if (total + entry.size > MAX_RUN_BYTES) {
        skipped.push({ path: entry.path, why: "the run is over 10 MB" });
        continue;
      }
      const target = NodePath.join(into, place.to);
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
      total += entry.size;
      copied.push(place.to);
    }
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
    console.log(JSON.stringify(copyRun(boardDir, labUrl, branch), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
