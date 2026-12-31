import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

import type {
  AppUpdateState,
  BoardBridge,
  BrowserTabState,
  EngineState,
  RecorderSnapshot,
} from "../src/connection/engineState";

const bridge: BoardBridge = {
  reportFirstPaint: (epochMs) => ipcRenderer.send("board:first-paint", epochMs),
  reportEngineConnected: (epochMs) => ipcRenderer.send("board:engine-connected", epochMs),
  logConnection: (line) => ipcRenderer.send("board:connection-log", line),
  engineState: () => ipcRenderer.invoke("board:engine-state"),
  onEngineState: (listener) => {
    const handler = (_event: IpcRendererEvent, state: EngineState) => listener(state);
    ipcRenderer.on("board:engine-state", handler);
    return () => void ipcRenderer.off("board:engine-state", handler);
  },
  engineToken: () => ipcRenderer.invoke("board:engine-token"),
  networkAccess: () => ipcRenderer.invoke("board:network-access"),
  setNetworkAccess: (enabled) => ipcRenderer.invoke("board:set-network-access", enabled),
  phoneFirewall: (port) => ipcRenderer.invoke("board:phone-firewall", port),
  answerPrompt: (accepted) => ipcRenderer.send("board:prompt-answer", accepted),
  pickFolder: () => ipcRenderer.invoke("board:pick-folder"),
  resolveFolder: (text) => ipcRenderer.invoke("board:resolve-folder", text),
  readLocalState: () => ipcRenderer.invoke("board:local-state-read"),
  writeLocalState: (text) => ipcRenderer.invoke("board:local-state-write", text),
  openRouterCache: {
    read: () => ipcRenderer.invoke("board:openrouter-cache-read"),
    refresh: (force) => ipcRenderer.invoke("board:openrouter-cache-refresh", force === true),
  },
  ensurePstack: (fresh) => ipcRenderer.invoke("board:ensure-pstack", fresh),
  onPstackCommit: (listener) => {
    const handler = (_event: IpcRendererEvent, commit: string) => listener(commit);
    ipcRenderer.on("board:pstack-commit", handler);
    return () => void ipcRenderer.off("board:pstack-commit", handler);
  },
  listAgentSkills: (projectRoot) => ipcRenderer.invoke("board:list-agent-skills", projectRoot),
  listArtifacts: (request) => ipcRenderer.invoke("board:list-artifacts", request),
  listGitWorktrees: (projectRoot) => ipcRenderer.invoke("board:list-git-worktrees", projectRoot),
  headOnOrigin: (worktree) => ipcRenderer.invoke("board:head-on-origin", worktree),
  labHeads: (branches) => ipcRenderer.invoke("board:lab-heads", branches),
  localEditors: () => ipcRenderer.invoke("board:local-editors"),
  openLocalEditor: (editor, path, root) =>
    ipcRenderer.invoke("board:open-local-editor", editor, path, root),
  moveCallFiles: (input) => ipcRenderer.invoke("board:move-call-files", input),
  migrateLegacyEvidence: (artifactsDir, worktrees) =>
    ipcRenderer.invoke("board:migrate-legacy-evidence", artifactsDir, worktrees),
  browser: {
    open: (id, url) => ipcRenderer.send("board:browser-open", id, url),
    close: (id) => ipcRenderer.send("board:browser-close", id),
    activate: (id) => ipcRenderer.send("board:browser-activate", id),
    navigate: (id, url) => ipcRenderer.send("board:browser-navigate", id, url),
    history: (id, delta) => ipcRenderer.send("board:browser-history", id, delta),
    reload: (id) => ipcRenderer.send("board:browser-reload", id),
    reloadIgnoreCache: (id) => ipcRenderer.send("board:browser-reload-hard", id),
    find: (id, query, options) => ipcRenderer.send("board:browser-find", id, query, options),
    stopFind: (id) => ipcRenderer.send("board:browser-stop-find", id),
    setZoom: (id, factor) => ipcRenderer.send("board:browser-zoom", id, factor),
    captureScreenshot: (id) => ipcRenderer.invoke("board:browser-screenshot", id),
    setBounds: (bounds) => ipcRenderer.send("board:browser-bounds", bounds),
    onTabState: (listener) => {
      const handler = (_event: IpcRendererEvent, state: BrowserTabState) => listener(state);
      ipcRenderer.on("board:browser-tab", handler);
      return () => void ipcRenderer.off("board:browser-tab", handler);
    },
  },
  appUpdate: {
    state: () => ipcRenderer.invoke("board:app-update-state"),
    onState: (listener) => {
      const handler = (_event: IpcRendererEvent, state: AppUpdateState) => listener(state);
      ipcRenderer.on("board:app-update-state", handler);
      return () => void ipcRenderer.off("board:app-update-state", handler);
    },
    check: () => ipcRenderer.send("board:app-update-check"),
    download: () => ipcRenderer.send("board:app-update-download"),
    restart: (activeRuns) => ipcRenderer.send("board:app-update-restart", activeRuns),
    setPrereleases: (enabled) => ipcRenderer.send("board:app-update-prereleases", enabled),
  },
  phonePush: {
    key: () => ipcRenderer.invoke("board:phone-push-key"),
    pickKey: () => ipcRenderer.invoke("board:phone-push-pick-key"),
    send: (push, tokens) => ipcRenderer.invoke("board:phone-push-send", push, tokens),
  },
  recorder: {
    snapshot: () => ipcRenderer.invoke("board:recorder-state"),
    onSnapshot: (listener) => {
      const handler = (_event: IpcRendererEvent, snapshot: RecorderSnapshot) => listener(snapshot);
      ipcRenderer.on("board:recorder-state", handler);
      return () => void ipcRenderer.off("board:recorder-state", handler);
    },
    start: (request) => ipcRenderer.send("board:recorder-start", request),
    stop: () => ipcRenderer.send("board:recorder-stop"),
    deleteAudio: (callId) => ipcRenderer.invoke("board:recorder-delete", callId),
    openFile: (file) => ipcRenderer.invoke("board:recording-open", file),
    readTrack: (range) => ipcRenderer.invoke("board:recording-read", range),
    screenSources: () => ipcRenderer.invoke("board:screen-sources"),
    pickScreen: (id) => ipcRenderer.invoke("board:screen-pick", id),
    onSample: (listener) => {
      const handler = (_event: IpcRendererEvent, t: number) => listener(t);
      ipcRenderer.on("board:screen-sample", handler);
      return () => void ipcRenderer.off("board:screen-sample", handler);
    },
    screenShot: (t, webp) => ipcRenderer.send("board:screen-shot", t, new Uint8Array(webp)),
    screenOff: (reason) => ipcRenderer.send("board:screen-off", reason),
    screenOn: () => ipcRenderer.send("board:screen-on"),
    placeScreens: (target) => ipcRenderer.invoke("board:screen-place", target),
    settleScreens: (callId) => ipcRenderer.send("board:screen-settle", callId),
    deleteScreens: (callId) => ipcRenderer.invoke("board:screen-delete", callId),
  },
};

contextBridge.exposeInMainWorld("board", bridge);
