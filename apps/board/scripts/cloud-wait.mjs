#!/usr/bin/env node
// Waits until any named branch moves on the remote repo or --timeout elapses, then exits 0.
import * as NodeChildProcess from "node:child_process";
import * as NodeURL from "node:url";

const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
const SAFE_BRANCH = /^[A-Za-z0-9._/-]+$/;

export function parseLsRemote(stdout) {
  const heads = {};
  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [sha, ref] = trimmed.split(/\s+/);
    if (!sha || !ref || !ref.startsWith("refs/heads/")) continue;
    heads[ref.slice("refs/heads/".length)] = sha;
  }
  return heads;
}

export function readHeads(repo, branches) {
  const refs = branches.map((branch) => `refs/heads/${branch}`);
  const stdout = NodeChildProcess.execFileSync(
    "git",
    ["ls-remote", "--heads", "--", repo, ...refs],
    {
      env: GIT_ENV,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  return parseLsRemote(stdout);
}

const changedBranches = (baseline, current, branches) =>
  branches.filter((branch) => (current[branch] ?? null) !== (baseline[branch] ?? null));

const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitForBranches({
  repo,
  branches,
  intervalSec = 60,
  timeoutSec = 1500,
  known = null,
  read = readHeads,
}) {
  if (!repo || repo.startsWith("-")) throw new Error("invalid --repo");
  if (!Array.isArray(branches) || branches.length === 0) throw new Error("missing --branches");
  for (const branch of branches) {
    if (!SAFE_BRANCH.test(branch) || branch.startsWith("-") || branch.includes("..")) {
      throw new Error(`unsafe branch name: ${branch}`);
    }
  }
  const intervalMs = Math.max(50, Math.round(intervalSec * 1000));
  const deadline = Date.now() + Math.max(0, Math.round(timeoutSec * 1000));
  let baseline = known;
  if (baseline === null) {
    try {
      baseline = read(repo, branches);
    } catch {
      baseline = {};
    }
  }
  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await waitMs(Math.min(intervalMs, remaining));
    let current;
    try {
      current = read(repo, branches);
    } catch {
      continue;
    }
    const moved = changedBranches(baseline, current, branches);
    if (moved.length > 0) {
      return { reason: "moved", moved, heads: current };
    }
  }
  let finalHeads = baseline;
  try {
    finalHeads = read(repo, branches);
  } catch {
    // Keep last known heads on timeout if the final check fails.
  }
  const moved = changedBranches(baseline, finalHeads, branches);
  return { reason: moved.length > 0 ? "moved" : "timeout", moved, heads: finalHeads };
}

function parseArgs(argv) {
  const args = { repo: "", branches: [], intervalSec: 60, timeoutSec: 1500, known: null };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === "--repo" && value !== undefined) {
      args.repo = value;
      i += 1;
    } else if (flag === "--branches" && value !== undefined) {
      args.branches = value
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean);
      i += 1;
    } else if (flag === "--interval" && value !== undefined) {
      args.intervalSec = Number(value);
      i += 1;
    } else if (flag === "--timeout" && value !== undefined) {
      args.timeoutSec = Number(value);
      i += 1;
    } else if (flag === "--known" && value !== undefined) {
      args.known = Object.fromEntries(
        value
          .split(",")
          .filter(Boolean)
          .map((pair) => {
            const at = pair.indexOf("=");
            return at === -1 ? [pair, ""] : [pair.slice(0, at), pair.slice(at + 1)];
          }),
      );
      i += 1;
    } else {
      throw new Error(`unknown argument: ${flag}`);
    }
  }
  if (!Number.isFinite(args.intervalSec) || args.intervalSec <= 0) {
    throw new Error("invalid --interval");
  }
  if (!Number.isFinite(args.timeoutSec) || args.timeoutSec < 0) {
    throw new Error("invalid --timeout");
  }
  return args;
}

if (process.argv[1] === NodeURL.fileURLToPath(import.meta.url)) {
  try {
    const parsed = parseArgs(process.argv.slice(2));
    const result = await waitForBranches(parsed);
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
}
