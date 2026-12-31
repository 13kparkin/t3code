import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { app, BrowserWindow, dialog, ipcMain, safeStorage } from "electron";

import { runtimeSupportsClient } from "./runtimeCompatibility";
import { createConnectionLog } from "./connectionLog";
import { createEngine, type EngineConfig, type TokenStore } from "./engine";
import { createLocalStateFile } from "./localState";
import { checkPhoneFirewall } from "./phoneFirewall";
import { createPhonePush } from "./phonePush";
import { pickFolder, resolveFolder } from "./pickFolder";
import { listAgentSkills } from "./agentSkills";
import { decodeListingRequest, listArtifactPaths } from "./artifactListing";
import { LabBranch } from "../src/domain/cloudRun";
import { headOnOrigin, labHeads, listGitWorktrees } from "./gitWorktrees";
import { migrateLegacyEvidence } from "./legacyEvidence";
import { decodeMoveFiles, moveCallFiles } from "./moveCall";
import { createOpenRouterCache } from "./openRouterCache";
import { createPstack } from "./pstack";
import { createWindowsEditors } from "./windowsEditors";
import {
  createLinuxHost,
  type LinuxHost,
  listDistros,
  nodeProcessRunner,
  resolveDistro,
  type RunningProcess,
} from "./wslEngine";

// The renderer reports wall-clock time because its performance clock starts at navigation.
// process.getCreationTime() is skewed under WSL (it once came out negative), so the clock
// starts at Node's init in the main process instead.
const isEpochMs = (value: unknown): value is number => Number.isFinite(value);
const sinceStart = (epochMs: number) => Math.round(epochMs - performance.timeOrigin);

const Settings = Schema.Struct({ wslDistro: Schema.optional(Schema.String) });
const TokenFile = Schema.Record(Schema.String, Schema.String);
const decodeText = Schema.decodeUnknownOption(Schema.String);
const decodeLabBranches = Schema.decodeUnknownOption(
  Schema.Array(LabBranch).check(Schema.isMaxLength(200)),
);
const decodeTexts = Schema.decodeUnknownOption(Schema.Array(Schema.String));
const decodeEditorOpen = Schema.decodeUnknownOption(
  Schema.Tuple([Schema.String, Schema.String, Schema.String]),
);
const decodePush = Schema.decodeUnknownOption(
  Schema.Struct({
    title: Schema.String,
    body: Schema.String,
    data: Schema.NullOr(Schema.Struct({ route: Schema.String, project: Schema.String })),
  }),
);
const decodeSettings = Schema.decodeUnknownOption(Schema.fromJsonString(Settings));
const decodeTokenFile = Schema.decodeUnknownOption(Schema.fromJsonString(TokenFile));

const readFileOrEmpty = (file: string): string => {
  try {
    return NodeFS.readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

const readDistroSetting = (file: string): string | undefined =>
  Option.getOrUndefined(
    Option.map(decodeSettings(readFileOrEmpty(file)), (settings) => settings.wslDistro),
  );

// Tokens are bearer credentials, so they stay encrypted at rest. Without an OS keystore they live
// only for this run and the next launch issues a fresh one.
function createTokenStore(file: string): TokenStore {
  const memory = new Map<string, string>();
  const load = (): Record<string, string> =>
    Option.getOrElse(decodeTokenFile(readFileOrEmpty(file)), () => ({}));
  return {
    read: (key) => {
      const cached = memory.get(key);
      if (cached !== undefined) return cached;
      const stored = load()[key];
      if (stored === undefined || !safeStorage.isEncryptionAvailable()) return null;
      try {
        return safeStorage.decryptString(Buffer.from(stored, "base64"));
      } catch {
        return null;
      }
    },
    write: (key, token) => {
      memory.set(key, token);
      if (!safeStorage.isEncryptionAvailable()) return;
      const stored = load();
      stored[key] = safeStorage.encryptString(token).toString("base64");
      NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
      NodeFS.writeFileSync(file, JSON.stringify(stored));
    },
  };
}

export function configFromEnv(env: NodeJS.ProcessEnv, distro: string | undefined): EngineConfig {
  return {
    engineUrl: env["AGENT_BOARD_ENGINE_URL"] || undefined,
    envToken: env["AGENT_BOARD_TOKEN"] || undefined,
    t3Home: env["AGENT_BOARD_T3_HOME"] || undefined,
    t3Cli: env["AGENT_BOARD_T3_CLI"] || undefined,
    distro,
  };
}

export function holdWslAcrossRestart(
  engineUrl: string | undefined,
  linux: Pick<LinuxHost, "holdAcrossRestart"> | null,
): void {
  if (engineUrl === undefined) linux?.holdAcrossRestart();
}

export interface EngineHandle {
  readonly host: Pick<LinuxHost, "shell">;
  /** Set when the board talks to an engine somewhere else than WSL on this PC. */
  readonly url: string | undefined;
  readonly start: () => void;
  /** Ends the idle process that keeps WSL running. T3's service keeps running. */
  readonly release: () => void;
  /** Keeps WSL running while the app restarts into an update. */
  readonly holdAcrossRestart: () => void;
}

export function registerEngineIpc(options: {
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
}): EngineHandle {
  const { env, platform } = options;
  const userData = app.getPath("userData");
  const distroSetting =
    env["AGENT_BOARD_WSL_DISTRO"] || readDistroSetting(NodePath.join(userData, "settings.json"));

  // A failed distro lookup rejects every host call, which the engine reports as Offline.
  const distroReady =
    platform === "win32" ? resolveDistro(nodeProcessRunner, distroSetting) : Promise.resolve(null);
  const hostReady: Promise<LinuxHost> = distroReady.then((distro) =>
    createLinuxHost({ platform, distro, runner: nodeProcessRunner }),
  );
  hostReady.catch(() => undefined);
  let distroName: Promise<string | null> | undefined;
  const readDistroName = () => {
    distroName ??= distroReady.then(
      async (distro) =>
        distro ??
        (await listDistros(nodeProcessRunner)).find((entry) => entry.isDefault)?.name ??
        null,
    );
    // A failed default-distro lookup is asked again on the next open; a failed configured-distro
    // check stays failed for the run, as it does for the engine's host.
    distroName.catch(() => (distroName = undefined));
    return distroName;
  };
  const host: Pick<LinuxHost, "exec" | "shell"> = {
    exec: async (argv, execOptions) => (await hostReady).exec(argv, execOptions),
    shell: async (script, shellOptions) => (await hostReady).shell(script, shellOptions),
  };

  let answer: ((accepted: boolean) => void) | null = null;
  const engine = createEngine({
    config: configFromEnv(env, distroSetting),
    runtimeCompatible: runtimeSupportsClient,
    host,
    fetch: globalThis.fetch,
    tokens: createTokenStore(NodePath.join(userData, "engine-tokens.json")),
    confirm: () => {
      const { promise, resolve } = Promise.withResolvers<boolean>();
      answer = resolve;
      return promise;
    },
    log: (message) => console.log(`board:engine ${message}`),
    sleep: (ms) => NodeTimersPromises.setTimeout(ms),
  });

  const ownPstack = env["AGENT_BOARD_PSTACK_DIR"];
  const pstack = createPstack(host, (commit) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send("board:pstack-commit", commit);
    }
  });
  engine.subscribe((state) => {
    if (state.phase === "ready" && !ownPstack) pstack.refresh();
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send("board:engine-state", state);
    }
  });
  ipcMain.handle("board:engine-state", () => engine.state());
  ipcMain.handle("board:engine-token", () => engine.token());
  ipcMain.handle("board:network-access", () => engine.networkAccess());
  ipcMain.handle("board:set-network-access", (_event, enabled) =>
    engine.setNetworkAccess(enabled === true),
  );
  ipcMain.handle("board:phone-firewall", (_event, port) =>
    Number.isInteger(port) && port > 0 && port < 65_536
      ? checkPhoneFirewall({
          platform,
          engineUrl: configFromEnv(env, distroSetting).engineUrl,
          host,
          runner: nodeProcessRunner,
          port,
        })
      : { kind: "not_applicable" },
  );
  ipcMain.on("board:prompt-answer", (_event, accepted) => {
    answer?.(accepted === true);
    answer = null;
  });
  ipcMain.handle("board:pick-folder", (event) =>
    pickFolder({
      host,
      platform,
      choose: async (startAt) => {
        const parent = BrowserWindow.fromWebContents(event.sender);
        const dialogOptions = {
          title: "Add project",
          properties: ["openDirectory" as const],
          ...(startAt === undefined ? {} : { defaultPath: startAt }),
        };
        const chosen = parent
          ? await dialog.showOpenDialog(parent, dialogOptions)
          : await dialog.showOpenDialog(dialogOptions);
        return chosen.canceled ? null : (chosen.filePaths[0] ?? null);
      },
    }),
  );
  ipcMain.handle("board:resolve-folder", (_event, text) =>
    resolveFolder(
      host,
      Option.getOrElse(decodeText(text), () => ""),
    ),
  );
  const windowsEditors = createWindowsEditors({
    platform,
    env,
    engineState: engine.state,
    distro: readDistroName,
    exists: NodeFS.existsSync,
    log: (message) => console.log(`board:editor ${message}`),
  });
  ipcMain.handle("board:local-editors", () => windowsEditors.list());
  ipcMain.handle("board:open-local-editor", (_event, editor, path, root) => {
    const request = Option.getOrUndefined(decodeEditorOpen([editor, path, root]));
    return request === undefined
      ? "The editor request was malformed."
      : windowsEditors.open(...request);
  });
  const localState = createLocalStateFile(NodePath.join(userData, "local-state.json"));
  ipcMain.handle("board:local-state-read", () => localState.read());
  ipcMain.handle("board:local-state-write", (_event, text) => {
    const contents = Option.getOrUndefined(decodeText(text));
    if (contents !== undefined) localState.write(contents);
  });
  const openRouterCache = createOpenRouterCache({
    filePath: NodePath.join(userData, "openrouter-models.json"),
  });
  ipcMain.handle("board:openrouter-cache-read", () => openRouterCache.read());
  ipcMain.handle("board:openrouter-cache-refresh", (_event, force) =>
    openRouterCache.refresh(force === true),
  );
  ipcMain.handle("board:ensure-pstack", (_event, fresh) =>
    ownPstack ? { ok: true, dir: ownPstack, commit: null } : pstack.ensure(fresh === true),
  );
  ipcMain.handle("board:list-agent-skills", (_event, text) =>
    listAgentSkills(
      host,
      Option.getOrElse(decodeText(text), () => ""),
      env["AGENT_BOARD_PSTACK_DIR"] || undefined,
    ),
  );
  ipcMain.handle("board:list-artifacts", (_event, request) =>
    Option.match(decodeListingRequest(request), {
      onNone: () => null,
      onSome: (valid) =>
        listArtifactPaths(host, configFromEnv(env, distroSetting).engineUrl, valid).catch(
          () => null,
        ),
    }),
  );
  ipcMain.handle("board:list-git-worktrees", (_event, text) =>
    listGitWorktrees(
      host,
      Option.getOrElse(decodeText(text), () => ""),
    ).catch(() => null),
  );
  ipcMain.handle("board:head-on-origin", (_event, text) =>
    headOnOrigin(
      host,
      Option.getOrElse(decodeText(text), () => ""),
    ).catch(() => null),
  );
  ipcMain.handle("board:lab-heads", (_event, branches) =>
    Option.match(decodeLabBranches(branches), {
      onNone: () => null,
      onSome: (valid) => labHeads(host, valid).catch(() => null),
    }),
  );
  ipcMain.handle("board:migrate-legacy-evidence", (_event, artifactsDir, worktrees) =>
    migrateLegacyEvidence(
      host,
      Option.getOrElse(decodeText(artifactsDir), () => ""),
      Option.getOrElse(decodeTexts(worktrees), () => []),
    ).catch(() => ""),
  );
  ipcMain.handle("board:move-call-files", (_event, request) =>
    Option.match(decodeMoveFiles(request), {
      onNone: () => "refused request",
      onSome: (input) => moveCallFiles(host, input),
    }),
  );
  const phonePush = createPhonePush({
    keyPath: createLocalStateFile(NodePath.join(userData, "phone-push-key")),
    readFile: (file) => NodeFS.readFileSync(file, "utf8"),
    fetch: globalThis.fetch,
    now: Date.now,
  });
  ipcMain.handle("board:phone-push-key", () => phonePush.key());
  ipcMain.handle("board:phone-push-pick-key", async (event) => {
    const parent = BrowserWindow.fromWebContents(event.sender);
    const dialogOptions = {
      title: "Firebase service-account key",
      properties: ["openFile" as const],
      filters: [{ name: "JSON", extensions: ["json"] }],
    };
    const chosen = parent
      ? await dialog.showOpenDialog(parent, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);
    const file = chosen.canceled ? undefined : chosen.filePaths[0];
    return file === undefined ? phonePush.key() : phonePush.setKeyPath(file);
  });
  ipcMain.handle("board:phone-push-send", (_event, push, tokens) => {
    const parsed = Option.getOrUndefined(decodePush(push));
    const list = Option.getOrUndefined(decodeTexts(tokens));
    return parsed === undefined || list === undefined
      ? { ok: false, reason: "The notification was malformed." }
      : phonePush.send(parsed, list);
  });
  const connectionLog = createConnectionLog(
    NodePath.join(userData, "logs", "board-connection.log"),
  );
  ipcMain.on("board:connection-log", (_event, text) => {
    const line = Option.getOrUndefined(decodeText(text));
    if (line !== undefined) connectionLog.append(line);
  });
  ipcMain.on("board:engine-connected", (_event, epochMs) => {
    if (isEpochMs(epochMs)) console.log(`board:engine-connected ${sinceStart(epochMs)} ms`);
  });
  ipcMain.on("board:first-paint", (_event, epochMs) => {
    if (isEpochMs(epochMs)) console.log(`board:first-paint ${sinceStart(epochMs)} ms`);
  });

  let linux: LinuxHost | null = null;
  let held: RunningProcess | null = null;
  return {
    host,
    url: configFromEnv(env, distroSetting).engineUrl,
    start: () => {
      void hostReady.then((ready) => {
        linux = ready;
        held = ready.hold();
      });
      void engine.start();
    },
    release: () => held?.kill(),
    holdAcrossRestart: () =>
      holdWslAcrossRestart(configFromEnv(env, distroSetting).engineUrl, linux),
  };
}
