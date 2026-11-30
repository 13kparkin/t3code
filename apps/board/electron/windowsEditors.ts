import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

import { EDITORS, type EditorId } from "@t3tools/contracts";

import type { EngineState } from "../src/connection/engineState";

interface EditorInstall {
  readonly id: EditorId;
  /** The folder under an install root. */
  readonly folder: string;
  /** The executable, relative to that folder. */
  readonly exe: string;
  /** VS Code's family opens WSL paths through Remote-WSL; the rest open the `\\wsl.localhost` path. */
  readonly opens: "vscode-remote" | "unc";
}

// The VS Code family runs `<App>.exe resources\app\out\cli.js`, which is all its code.cmd shim does,
// because Node refuses to spawn a .cmd without a shell.
const CLI_JS = "resources\\app\\out\\cli.js";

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

export interface FoundEditor {
  readonly install: EditorInstall;
  /** The install folder that holds every file the editor needs. */
  readonly dir: string;
}

export interface EditorLaunch {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  /** Set over the app's own environment; undefined removes a variable. */
  readonly env: Readonly<Record<string, string | undefined>>;
}

export type LaunchPlan =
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
  !/[\u0000-\u001f]/.test(path);

/** How an editor opens `path`, an engine path inside `root`, or why it must not. */
export function launchFor(
  editor: FoundEditor,
  distro: string,
  path: string,
  root: string,
): LaunchPlan {
  if (!/^[A-Za-z0-9._-]+$/.test(distro)) {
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
    return { ok: true, launch: { command: exe, args: [unc], env: {} } };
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
      env: { ELECTRON_RUN_AS_NODE: "1", VSCODE_DEV: undefined },
    },
  };
}

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** An engine in WSL on this PC: the service the app found, or a loopback URL, which WSL2 forwards into WSL. */
export function isLocalWslEngine(platform: NodeJS.Platform, state: EngineState): boolean {
  return (
    platform === "win32" &&
    state.phase === "ready" &&
    (state.source === "service" || LOOPBACK_HOSTS.has(new URL(state.origin).hostname))
  );
}

export interface WindowsEditors {
  readonly list: () => ReadonlyArray<EditorId>;
  /** Null once the editor started, otherwise the reason it did not. */
  readonly open: (editor: string, path: string, root: string) => Promise<string | null>;
}

function spawnDetached(launch: EditorLaunch): Promise<string | null> {
  const { promise, resolve } = Promise.withResolvers<string | null>();
  const env = { ...process.env, ...launch.env };
  for (const [key, value] of Object.entries(launch.env)) if (value === undefined) delete env[key];
  const child = NodeChildProcess.spawn(launch.command, launch.args, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env,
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
  /** The distro the engine runs in, by name. */
  readonly distro: () => Promise<string>;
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
      const plan = launchFor(editor, await deps.distro(), path, root);
      if (!plan.ok) return plan.reason;
      deps.log?.(`board:editor ${JSON.stringify([plan.launch.command, ...plan.launch.args])}`);
      return launch(plan.launch);
    },
  };
}
