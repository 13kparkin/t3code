#!/usr/bin/env node
// Installs the board-rules plugin into Claude Code's user scope.
// `--config-dir <dir>` (or CLAUDE_CONFIG_DIR) targets an isolated Claude config instead of ~/.claude.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

const MARKETPLACE = "agent-board";
const PLUGIN = "board-rules";
const PLUGIN_ID = `${PLUGIN}@${MARKETPLACE}`;
const RENAMED_FROM_ID = `omp-kit@${MARKETPLACE}`;
const MARKETPLACE_DIR = NodeURL.fileURLToPath(new URL("../plugins", import.meta.url));
const FOLDER_VERSION = JSON.parse(
  NodeFS.readFileSync(
    NodePath.join(MARKETPLACE_DIR, PLUGIN, ".claude-plugin", "plugin.json"),
    "utf8",
  ),
).version;

/** Runs each step that is not done yet and returns one status line per step. */
export function install(env) {
  const claude = (...args) =>
    NodeChildProcess.execFileSync("claude", ["plugin", ...args], { env, encoding: "utf8" });
  const claudeJson = (...args) => JSON.parse(claude(...args, "--json"));
  const lines = [];

  const marketplace = claudeJson("marketplace", "list").find((entry) => entry.name === MARKETPLACE);
  if (marketplace && marketplace.path !== MARKETPLACE_DIR) {
    throw new Error(
      `Marketplace ${MARKETPLACE} already points at ${marketplace.path}. Remove it with \`claude plugin marketplace remove ${MARKETPLACE}\` and rerun.`,
    );
  }
  if (marketplace) {
    lines.push(`marketplace ${MARKETPLACE}: skipped, already added`);
  } else {
    claude("marketplace", "add", MARKETPLACE_DIR);
    lines.push(`marketplace ${MARKETPLACE}: added`);
  }

  const installed = claudeJson("list").filter((entry) => entry.scope === "user");
  if (installed.some((entry) => entry.id === RENAMED_FROM_ID)) {
    claude("uninstall", RENAMED_FROM_ID, "--scope", "user");
    lines.push(`plugin ${RENAMED_FROM_ID}: removed, renamed to ${PLUGIN_ID}`);
  }

  const plugin = installed.find((entry) => entry.id === PLUGIN_ID);
  // Claude runs its cached copy, so a copy older than this checkout lacks its newer hooks.
  if (plugin?.version !== undefined && plugin.version !== FOLDER_VERSION) {
    claude("update", PLUGIN_ID, "--scope", "user");
    lines.push(`plugin ${PLUGIN_ID}: updated from ${plugin.version} to ${FOLDER_VERSION}`);
  }
  if (plugin?.enabled) {
    lines.push(`plugin ${PLUGIN_ID}: skipped, already installed and enabled`);
  } else if (plugin) {
    claude("enable", PLUGIN_ID, "--scope", "user");
    lines.push(`plugin ${PLUGIN_ID}: enabled`);
  } else {
    claude("install", PLUGIN_ID, "--scope", "user");
    lines.push(`plugin ${PLUGIN_ID}: installed`);
  }
  return lines;
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href) {
  const { values } = NodeUtil.parseArgs({ options: { "config-dir": { type: "string" } } });
  const env = { ...process.env };
  if (values["config-dir"]) env.CLAUDE_CONFIG_DIR = NodePath.resolve(values["config-dir"]);
  try {
    for (const line of install(env)) console.log(line);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
