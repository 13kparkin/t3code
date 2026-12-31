import type { BoardBridge, EngineState, EngineTokenResult, FolderResult } from "./engineState";

type EngineBridge = Pick<
  BoardBridge,
  | "engineState"
  | "onEngineState"
  | "engineToken"
  | "answerPrompt"
  | "pickFolder"
  | "resolveFolder"
  | "readLocalState"
  | "writeLocalState"
  | "openRouterCache"
  | "ensurePstack"
  | "onPstackCommit"
  | "listAgentSkills"
  | "listArtifacts"
  | "listGitWorktrees"
  | "headOnOrigin"
  | "labHeads"
  | "localEditors"
  | "openLocalEditor"
  | "migrateLegacyEvidence"
  | "logConnection"
>;

// Without the main process there is no WSL to ask, so the engine rejects a folder that is missing.
function webFolder(text: string): FolderResult {
  const path = text.trim();
  if (/^\/mnt\/[a-z](\/|$)/.test(path) || /^([A-Za-z]:[\\/]|\\\\)/.test(path)) {
    return {
      ok: false,
      reason: "That folder is outside WSL. Pick one inside the Linux distro, such as /home.",
    };
  }
  return path.startsWith("/")
    ? { ok: true, path: path.replace(/\/+$/, "") || "/" }
    : { ok: false, reason: "Use an absolute WSL path, such as /home/me/project." };
}

const LOCAL_STATE_KEY = "board:local-state";

// `dev:web` has no Electron main process, so the lane scripts pass the engine and a token directly.
function webBridge(): EngineBridge {
  const url = import.meta.env.AGENT_BOARD_ENGINE_URL;
  const token = import.meta.env.AGENT_BOARD_TOKEN;
  const state: EngineState = url
    ? { phase: "ready", origin: new URL(url).origin, source: "url" }
    : {
        phase: "offline",
        reason: "Set AGENT_BOARD_ENGINE_URL to reach an engine from the browser.",
      };
  const result: EngineTokenResult = token
    ? { ok: true, token }
    : { ok: false, error: "unavailable", detail: "Set AGENT_BOARD_TOKEN." };
  return {
    engineState: () => Promise.resolve(state),
    onEngineState: () => () => undefined,
    engineToken: () => Promise.resolve(result),
    answerPrompt: () => undefined,
    logConnection: (line) => console.info(`board:connection ${line}`),
    pickFolder: () =>
      Promise.resolve({
        ok: false,
        reason: "The folder picker needs the desktop app. Type a WSL path instead.",
      }),
    resolveFolder: (text) => Promise.resolve(webFolder(text)),
    readLocalState: () => Promise.resolve(localStorage.getItem(LOCAL_STATE_KEY) ?? ""),
    writeLocalState: (text) => Promise.resolve(localStorage.setItem(LOCAL_STATE_KEY, text)),
    openRouterCache: {
      read: () => Promise.resolve(null),
      refresh: () => Promise.resolve(null),
    },
    // Without the main process there is no WSL home to read.
    listAgentSkills: () => Promise.resolve(""),
    listArtifacts: () => Promise.resolve(null),
    listGitWorktrees: () => Promise.resolve(null),
    headOnOrigin: () => Promise.resolve(null),
    labHeads: () => Promise.resolve(null),
    localEditors: () => Promise.resolve([]),
    openLocalEditor: () => Promise.resolve("Opening a local editor needs the desktop app."),
    migrateLegacyEvidence: () => Promise.resolve(""),
    onPstackCommit: () => () => undefined,
    ensurePstack: () => {
      const dir = import.meta.env.AGENT_BOARD_PSTACK_DIR;
      return Promise.resolve(
        dir
          ? { ok: true, dir, commit: null }
          : { ok: false, reason: "Set AGENT_BOARD_PSTACK_DIR to a pstack-t3 checkout." },
      );
    },
  };
}

// Plain tests load this module without a DOM.
export const engineBridge: EngineBridge = globalThis.window?.board ?? webBridge();
