#!/usr/bin/env node
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import {
  changedSources,
  exitDeferred,
  git,
  markPlanted,
  readConfig,
  readOr,
  restorePlanted,
  spawn,
  startHeavyRun,
  ticketArgs,
  usage,
  writeWhole,
} from "./quality.mjs";

export const BLIND_HOOK_VERSION = "0.2.0";

const atLeast = (version, floor) => {
  const [have, want] = [version, floor].map((text) => text.split(".").map(Number));
  const index = have.findIndex((part, at) => part !== want[at]);
  return index === -1 || have[index] > want[index];
};

/** Why the board-rules hook cannot keep the blind-mutator from tests, or null when it will. `plugins` is `claude plugin list --json`. */
export function blindBlocker(provider, plugins) {
  if (provider !== "claude") {
    return `the blind-mutator target runs on ${provider}, where the board-rules hook cannot keep it from tests`;
  }
  const plugin = plugins.find(
    (entry) => entry.id === "board-rules@agent-board" && entry.scope === "user",
  );
  if (plugin?.enabled !== true) {
    return "board-rules is not installed and enabled for Claude; run node apps/board/scripts/install-board-rules.mjs";
  }
  return atLeast(plugin.version ?? "0.0.0", BLIND_HOOK_VERSION)
    ? null
    : `board-rules ${plugin.version} predates the blind-mutator allowlist in ${BLIND_HOOK_VERSION}; run install-board-rules.mjs`;
}

const listFiles = (dir, prefix = "") =>
  NodeFS.readdirSync(NodePath.join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
    const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    return entry.isDirectory() ? listFiles(dir, path) : [path];
  });

function blindPrepare(argv) {
  const usageLine =
    "Usage: node <board folder>/bin/quality-blind.mjs prepare <ticket key> <evidence folder> --base <ref> --provider <driver of the blind-mutator target>";
  const { evidence, flag } = ticketArgs(argv.slice(1), usageLine);
  const [baseRef, provider] = [flag("--base"), flag("--provider")];
  if (baseRef === undefined || provider === undefined)
    usage("Name --base and --provider.", usageLine);
  const root = git(["rev-parse", "--show-toplevel"]);
  const sha = git(["rev-parse", "HEAD"]);
  const blind = NodePath.join(evidence, "blind");
  const output = NodePath.join(evidence, "blind.txt");
  NodeFS.rmSync(blind, { recursive: true, force: true });
  NodeFS.rmSync(output, { force: true });
  let plugins = [];
  try {
    plugins = JSON.parse(spawn("claude", ["plugin", "list", "--json"]).stdout);
  } catch {
    plugins = [];
  }
  const blocker = blindBlocker(provider, plugins);
  if (blocker !== null) {
    writeWhole(output, `${sha}\nNOT RUN: ${blocker}\n`);
    console.log(`NOT RUN: ${blocker}`);
    return;
  }
  const config = readConfig();
  // With no test globs, every changed test would be copied into the folder meant to hold none.
  if (config.get("Tests") === undefined) {
    writeWhole(output, `${sha}\nNOT RUN: quality.md has no Tests: line\n`);
    console.log("NOT RUN: quality.md has no Tests: line");
    return;
  }
  const { sources } = changedSources(config, git(["merge-base", "HEAD", baseRef]), root);
  for (const path of sources) {
    const target = NodePath.join(blind, "src", path);
    NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
    NodeFS.writeFileSync(target, spawn("git", ["show", `HEAD:${path}`], { cwd: root }).stdout);
  }
  NodeFS.mkdirSync(NodePath.join(blind, "mutants"), { recursive: true });
  console.log(`Blind folder: ${blind}`);
}

/** The one copied source file mutant `name` changes, or why it is invalid. */
function plantedPath(blind, name) {
  const files = listFiles(NodePath.join(blind, "mutants", name));
  if (files.length !== 1) return { invalid: `plants ${files.length} files, not 1` };
  const original = readOr(NodePath.join(blind, "src", files[0]), null);
  return original === null
    ? { invalid: `names ${files[0]}, which is not a copied source file` }
    : { path: files[0], original };
}

function runMutant({ name, blind, root, test }) {
  const mutants = NodePath.join(blind, "mutants");
  const observable = /^Observable: (.*\S)/m.exec(
    readOr(NodePath.join(mutants, `${name}.md`), ""),
  )?.[1];
  if (observable === undefined)
    return { line: `INVALID ${name} has no Observable: line in ${name}.md` };
  const planted = plantedPath(blind, name);
  if (planted.invalid !== undefined) return { line: `INVALID ${name} ${planted.invalid}` };
  const { path, original } = planted;
  const mutant = NodeFS.readFileSync(NodePath.join(mutants, name, path), "utf8");
  if (mutant === original) return { line: `INVALID ${name} leaves ${path} unchanged` };
  const before = original.split("\n");
  const at = mutant.split("\n").findIndex((text, index) => text !== before[index]) + 1;
  markPlanted([path]);
  NodeFS.writeFileSync(NodePath.join(root, path), mutant);
  const result = spawn(test, [], {
    cwd: root,
    env: { ...process.env, QUALITY_FILES: path },
    shell: true,
  });
  const { problem } = restorePlanted();
  if (problem !== null) return { stop: problem };
  if (git(["status", "--porcelain"]) !== "") {
    return { stop: `restoring ${path} left the worktree dirty; restore it by hand` };
  }
  return {
    line:
      result.code === 0
        ? `SURVIVED ${name} ${path}:${at}; Observable: ${observable}`
        : `CAUGHT ${name} ${path}:${at}`,
  };
}

/** Why the `Test:` command cannot judge a mutant: it already fails on HEAD for a planted file. */
function failingBaseline(blind, names, root, test) {
  const paths = new Set(names.map((name) => plantedPath(blind, name).path).filter(Boolean));
  for (const path of paths) {
    const { code } = spawn(test, [], {
      cwd: root,
      env: { ...process.env, QUALITY_FILES: path },
      shell: true,
    });
    if (code !== 0) return `Test: fails on HEAD for ${path} (exit ${code})`;
  }
  return null;
}

function blindRun(argv) {
  const { evidence } = ticketArgs(
    argv.slice(1),
    "Usage: node <board folder>/bin/quality-blind.mjs run <ticket key> <evidence folder>",
  );
  const root = git(["rev-parse", "--show-toplevel"]);
  const sha = git(["rev-parse", "HEAD"]);
  const output = NodePath.join(evidence, "blind.txt");
  const release = startHeavyRun(
    (reason) => exitDeferred(output, `${sha}\nNOT RUN: deferred, ${reason}\n`),
    (problem) => exitDeferred(output, `${sha}\nNOT RUN: ${problem}\n`, 1),
  );
  try {
    const blind = NodePath.join(evidence, "blind");
    const test = readConfig().get("Test");
    const names = NodeFS.existsSync(NodePath.join(blind, "mutants"))
      ? NodeFS.readdirSync(NodePath.join(blind, "mutants"), { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
          .toSorted()
      : [];
    const lines = [sha];
    // The board-rules hook writes .guarded on the blind-mutator's first allowed call, which proves it governed the session.
    if (!NodeFS.existsSync(NodePath.join(blind, ".guarded"))) {
      lines.push("NOT RUN: no board-rules hook governed the blind-mutator session");
    } else if (test === undefined) lines.push("NOT RUN: quality.md has no Test: line");
    else if (names.length === 0) lines.push("NOT RUN: the blind-mutator planted no bugs");
    const baseline = lines.length > 1 ? null : failingBaseline(blind, names, root, test);
    if (baseline !== null) lines.push(`NOT RUN: ${baseline}`);
    for (const name of lines.length > 1 ? [] : names) {
      const result = runMutant({ name, blind, root, test });
      if (result.stop !== undefined) {
        lines.push(`NOT RUN: ${result.stop}`);
        process.exitCode = 1;
        break;
      }
      lines.push(result.line);
    }
    writeWhole(output, `${lines.join("\n")}\n`);
    console.log(lines.join("\n"));
  } finally {
    release();
  }
}

const COMMANDS = { prepare: blindPrepare, run: blindRun };

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const command = COMMANDS[argv[0]];
  if (command === undefined) {
    usage(
      "Name prepare or run.",
      "Usage: node <board folder>/bin/quality-blind.mjs prepare|run <ticket key> <evidence folder>",
    );
  }
  command(argv);
}
