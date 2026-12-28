import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

import { EDITORS, type EditorId } from "@t3tools/contracts/editor";

import type { EngineState } from "../src/connection/engineState";

interface EditorInstall {
  readonly id: EditorId;
  readonly folder: string;
  readonly exe: string;
  readonly opens: "vscode-remote" | "unc";
}

// The VS Code family runs `<App>.exe resources\app\out\cli.js`, which is all its code.cmd shim does,
// because Node refuses to spawn a .cmd without a shell.
const CLI_JS = "resources\\app\\out\\cli.js";

// The engine's bearer token stays out of the editor, whose terminal would show it.
const EDITOR_ENV = { AGENT_BOARD_TOKEN: undefined };

const WINDOWS_EDITORS: ReadonlyArray<EditorInstall> = [
  { id: "vscode", folder: "Microsoft VS Code", exe: "Code.exe", opens: "vscode-remote" },
  {
    id: "vscode-insiders",
    folder: "Microsoft VS Code Insiders",
    exe: "Code - Insiders.exe",
    opens: "vscode-remote",
  },
  { id: "cursor", folder: "cursor", exe: "Cursor.exe", opens: "vscode-remote" },
  { id: "zed", folder: "Zed", exe: "bin\\Zed.exe", opens: "unc" },
];

interface FoundEditor {
  readonly install: EditorInstall;
  /** The install folder that holds every file the editor needs. */
  readonly dir: string;
}

export interface EditorLaunch {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  /** Set over the app's own environment. Node's spawn leaves out a variable set to undefined. */
  readonly env: Readonly<Record<string, string | undefined>>;
}

type LaunchPlan =
  | { readonly ok: true; readonly launch: EditorLaunch }
  | { readonly ok: false; readonly reason: string };

/** The Windows editors installed under T3's own Windows install roots, in table order. */
export function detectWindowsEditors(
  env: NodeJS.ProcessEnv,
  exists: (file: string) => boolean,
): ReadonlyArray<FoundEditor> {
  const roots = [
    env["LOCALAPPDATA"] && NodePath.win32.join(env["LOCALAPPDATA"], "Programs"),
    env["ProgramFiles"],
    env["ProgramFiles(x86)"],
  ].filter((root): root is string => !!root);
  const found: FoundEditor[] = [];
  for (const install of WINDOWS_EDITORS) {
    const needs = install.opens === "vscode-remote" ? [install.exe, CLI_JS] : [install.exe];
    const dir = roots
      .map((root) => NodePath.win32.join(root, install.folder))
      .find((candidate) => needs.every((file) => exists(NodePath.win32.join(candidate, file))));
    if (dir !== undefined) found.push({ install, dir });
  }
  return found;
}

const isCleanPosixPath = (path: string) =>
  path.startsWith("/") &&
  NodePath.posix.normalize(path) === path &&
  (path === "/" || !path.endsWith("/")) &&
  !/[\u0000-\u001f\\]/.test(path);

/** How an editor opens `path`, an engine path inside `root`, or why it must not. */
export function launchFor(
  editor: FoundEditor,
  distro: string,
  path: string,
  root: string,
): LaunchPlan {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(distro)) {
    return { ok: false, reason: `"${distro}" is not a WSL distro name.` };
  }
  if (!isCleanPosixPath(path) || !isCleanPosixPath(root)) {
    return { ok: false, reason: "That is not a WSL path." };
  }
  if (path !== root && !path.startsWith(root === "/" ? "/" : `${root}/`)) {
    return { ok: false, reason: "That file is outside its project." };
  }
  const { install, dir } = editor;
  const exe = NodePath.win32.join(dir, install.exe);
  if (install.opens === "unc") {
    const unc = `\\\\wsl.localhost\\${distro}${path.replaceAll("/", "\\")}`;
    return { ok: true, launch: { command: exe, args: [unc], env: EDITOR_ENV } };
  }
  // The board opens a folder as its own root, and a file always sits inside one.
  const isFolder = path === root;
  const uri = `vscode-remote://wsl+${distro}${path.split("/").map(encodeURIComponent).join("/")}`;
  const definition = EDITORS.find((entry) => entry.id === install.id);
  const baseArgs = definition && "baseArgs" in definition ? definition.baseArgs : [];
  return {
    ok: true,
    launch: {
      command: exe,
      args: [
        NodePath.win32.join(dir, CLI_JS),
        ...baseArgs,
        ...(isFolder ? ["--new-window", "--folder-uri", uri] : ["--file-uri", uri]),
      ],
      env: {
        ...EDITOR_ENV,
        ELECTRON_RUN_AS_NODE: "1",
        VSCODE_DEV: undefined,
        VSCODE_IPC_HOOK_CLI: undefined,
      },
    },
  };
}

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Whether the engine is in WSL on this PC. A loopback URL counts, because WSL2 forwards Windows loopback into WSL. */
export function isLocalWslEngine(platform: NodeJS.Platform, state: EngineState): boolean {
  if (platform !== "win32" || state.phase !== "ready") return false;
  // shortcut: a loopback port tunnelled to another machine passes too, upgrade if such setups appear.
  return (
    state.source === "service" ||
    (URL.canParse(state.origin) && LOOPBACK_HOSTS.has(new URL(state.origin).hostname))
  );
}

interface WindowsEditors {
  readonly list: () => ReadonlyArray<EditorId>;
  /** Null once the editor started, otherwise the reason it did not. */
  readonly open: (editor: string, path: string, root: string) => Promise<string | null>;
}

function spawnDetached(launch: EditorLaunch): Promise<string | null> {
  const { promise, resolve } = Promise.withResolvers<string | null>();
  const child = NodeChildProcess.spawn(launch.command, launch.args, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env, ...launch.env },
  });
  child.once("spawn", () => {
    child.unref();
    resolve(null);
  });
  child.once("error", (error) => resolve(error.message));
  return promise;
}

export function createWindowsEditors(deps: {
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  readonly engineState: () => EngineState;
  /** Null when WSL names no distro for the engine. */
  readonly distro: () => Promise<string | null>;
  readonly exists: (file: string) => boolean;
  readonly launch?: (launch: EditorLaunch) => Promise<string | null>;
  readonly log?: (message: string) => void;
}): WindowsEditors {
  let found: ReadonlyArray<FoundEditor> | undefined;
  const available = () => {
    if (!isLocalWslEngine(deps.platform, deps.engineState())) return [];
    found ??= detectWindowsEditors(deps.env, deps.exists);
    return found;
  };
  const launch = deps.launch ?? spawnDetached;
  return {
    list: () => available().map((editor) => editor.install.id),
    open: async (editorId, path, root) => {
      const editor = available().find((entry) => entry.install.id === editorId);
      if (editor === undefined) return "That editor is not available here.";
      const distro = await deps.distro().catch(() => null);
      if (distro === null) return "WSL did not name the distro the engine runs in.";
      const plan = launchFor(editor, distro, path, root);
      if (!plan.ok) return plan.reason;
      deps.log?.(JSON.stringify([plan.launch.command, ...plan.launch.args]));
      return launch(plan.launch);
    },
  };
}
