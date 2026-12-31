import { inBatches } from "@agent-board/app/domain/batches";
import { BOARDS_DIR } from "@agent-board/app/domain/board";
import { isBoardInstance } from "@agent-board/app/domain/orchestratorInstanceId";
import { fileText } from "@agent-board/app/domain/storeRead";
import { createReadTunnelHostname } from "@agent-board/app/settings/phonePairing";
import {
  AVAILABLE_CONNECTION_STATE,
  ConnectionBlockedError,
  ConnectionTransientError,
  credentialConnectionId,
  CredentialStore,
} from "@t3tools/client-runtime/connection";
import { createAuthEnvironmentAtoms } from "@t3tools/client-runtime/state/auth";
import { createAssetEnvironmentAtoms } from "@t3tools/client-runtime/state/assets";
import { createDeviceEnvironmentAtoms } from "@t3tools/client-runtime/state/device";
import { createIssueTrackerEnvironmentAtoms } from "@t3tools/client-runtime/state/issue-trackers";
import { createPreviewEnvironmentAtoms } from "@t3tools/client-runtime/state/preview";
import { createSourceControlEnvironmentAtoms } from "@t3tools/client-runtime/state/source-control";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { createEnvironmentProjectAtoms } from "@t3tools/client-runtime/state/projects";
import { createServerEnvironmentAtoms } from "@t3tools/client-runtime/state/server";
import { createEnvironmentSessionAtoms } from "@t3tools/client-runtime/state/session";
import {
  type AtomCommandResult,
  createEnvironmentRpcCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  createEnvironmentShellAtoms,
  createEnvironmentSnapshotAtom,
} from "@t3tools/client-runtime/state/shell";
import { createVcsEnvironmentAtoms } from "@t3tools/client-runtime/state/vcs";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { FilesystemBrowseError } from "@t3tools/contracts/filesystem";
import { ProjectListEntriesError } from "@t3tools/contracts/project";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { parseUrl } from "@t3tools/shared/url";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import * as Notifications from "expo-notifications";
import { Linking } from "react-native";

import { type ProjectFiles, READ_BATCH } from "../board/boardAtoms";
import { type BoardProject, foldBoardScan } from "./boardScan";
import { pairingErrorText, readPairingRequest } from "./pairing";
import { connectionAtomRuntime, connectPairingUrl, environmentCatalog } from "./runtime";
import { type EngineStatus, isBoundToPhone, pairedEngineStatus } from "./status";

/** The one engine the phone is paired with, and how its connection is doing. */
export const engineStatusAtom = Atom.make((get): EngineStatus => {
  const catalog = get(environmentCatalog.catalogValueAtom);
  if (!catalog.isReady) return { kind: "loading" };
  const [entry] = catalog.entries.values();
  if (entry === undefined) return { kind: "unpaired" };
  const { environmentId, label } = entry.target;
  const state = AsyncResult.getOrElse(
    get(environmentCatalog.stateAtom(environmentId)),
    () => AVAILABLE_CONNECTION_STATE,
  );
  return pairedEngineStatus(environmentId, label, state);
}).pipe(Atom.withLabel("engine-status"));

export const boundToPhoneAtom = connectionAtomRuntime
  .atom((get) =>
    Effect.gen(function* () {
      const [entry] = get(environmentCatalog.catalogValueAtom).entries.values();
      if (entry?.target._tag !== "BearerConnectionTarget") return null;
      const credentials = yield* CredentialStore.ConnectionCredentialStore;
      const credential = yield* credentials.get(credentialConnectionId(entry.target.connectionId));
      return Option.match(credential, { onNone: () => null, onSome: isBoundToPhone });
    }),
  )
  .pipe(Atom.withLabel("bound-to-phone"));

export const environmentShell = createEnvironmentShellAtoms(connectionAtomRuntime);
export const environmentSnapshot = createEnvironmentSnapshotAtom(environmentShell.stateAtom);
export const environmentProjects = createEnvironmentProjectAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  snapshotAtom: environmentSnapshot,
});
export const environmentSession = createEnvironmentSessionAtoms(connectionAtomRuntime);
export const assetEnvironment = createAssetEnvironmentAtoms(connectionAtomRuntime);
export const authEnvironment = createAuthEnvironmentAtoms(connectionAtomRuntime);
export const deviceEnvironment = createDeviceEnvironmentAtoms(connectionAtomRuntime);
export const previewEnvironment = createPreviewEnvironmentAtoms(connectionAtomRuntime);
export const sourceControlEnvironment = createSourceControlEnvironmentAtoms(connectionAtomRuntime);
export const issueTrackerEnvironment = createIssueTrackerEnvironmentAtoms(connectionAtomRuntime);
export const vcsEnvironment = createVcsEnvironmentAtoms(connectionAtomRuntime);
export const readTunnelHostname = createReadTunnelHostname(connectionAtomRuntime);
export const serverEnvironment = createServerEnvironmentAtoms(connectionAtomRuntime, {
  initialConfigValueAtom: environmentSession.initialConfigValueAtom,
});

/** The engine's live settings, or null until connected and received. */
export const engineSettingsAtom = Atom.make((get) => {
  const status = get(engineStatusAtom);
  return status.kind === "connected"
    ? get(serverEnvironment.settingsValueAtom(status.environmentId))
    : null;
}).pipe(Atom.withLabel("engine-settings"));

/** Every non-board provider instance reported by the connected engine. */
export const engineProvidersAtom = Atom.make((get) => {
  const status = get(engineStatusAtom);
  if (status.kind !== "connected") return [];
  const providers = get(serverEnvironment.providersValueAtom(status.environmentId));
  return providers === null
    ? []
    : providers.filter((provider) => !isBoardInstance(provider.instanceId));
}).pipe(Atom.withLabel("engine-providers"));
const listEntries = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "phone:board:list-entries",
  tag: WS_METHODS.projectsListEntries,
});
const readFile = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "phone:board:read-file",
  tag: WS_METHODS.projectsReadFile,
});
const writeFile = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "phone:board:write-file",
  tag: WS_METHODS.projectsWriteFile,
});
const fileMetadata = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "phone:board:file-metadata",
  tag: WS_METHODS.filesystemGetMetadata,
});
const browseDirectory = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "phone:board:browse-directory",
  tag: WS_METHODS.filesystemBrowse,
});
const isProjectListEntriesError = Schema.is(ProjectListEntriesError);
const isFilesystemBrowseError = Schema.is(FilesystemBrowseError);

type FailedCommand = Extract<AtomCommandResult<unknown, unknown>, { readonly _tag: "Failure" }>;

export const commandError = (result: FailedCommand) => {
  const failure = squashAtomCommandFailure(result);
  return failure instanceof Error ? failure : new Error(String(failure));
};

export function engineFiles(registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) {
  return {
    list: async (cwd, directoryPath) => {
      const result = await runAtomCommand(
        registry,
        listEntries,
        { environmentId, input: { cwd, directoryPath } },
        { reportFailure: false },
      );
      if (result._tag === "Success") return result.value.entries;
      const failure = squashAtomCommandFailure(result);
      if (isProjectListEntriesError(failure) && failure.failure === "directory_list_failed") {
        return null;
      }
      throw commandError(result);
    },
    read: async (cwd, relativePath) => {
      const result = await runAtomCommand(
        registry,
        readFile,
        { environmentId, input: { cwd, relativePath, allowMissing: true } },
        { reportFailure: false },
      );
      if (result._tag === "Failure") throw commandError(result);
      return fileText(relativePath, result.value);
    },
    sizes: async (paths) => {
      const result = await runAtomCommand(
        registry,
        fileMetadata,
        { environmentId, input: { paths } },
        { reportFailure: false },
      );
      if (result._tag === "Failure") throw commandError(result);
      return result.value.entries.map((entry) => entry?.byteLength ?? null);
    },
  } satisfies ProjectFiles;
}

/** Lists directory children at an absolute or `~/` host path; missing or unreadable folders return `[]`, while transport errors throw. */
export async function browseEngineDirectory(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  partialPath: string,
): Promise<ReadonlyArray<{ readonly name: string; readonly fullPath: string }>> {
  const result = await runAtomCommand(
    registry,
    browseDirectory,
    { environmentId, input: { partialPath } },
    { reportFailure: false },
  );
  if (result._tag === "Success") return result.value.entries;
  const failure = squashAtomCommandFailure(result);
  if (
    isFilesystemBrowseError(failure) &&
    (failure.pathMissing === true || failure.failure === "read_directory_failed")
  ) {
    return [];
  }
  throw commandError(result);
}

/** Writes one project file through the engine: a card's Archive, or this phone's row in `phones.json`. */
export async function writeEngineFile(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  input: { readonly cwd: string; readonly relativePath: string; readonly contents: string },
) {
  const result = await runAtomCommand(
    registry,
    writeFile,
    { environmentId, input },
    { reportFailure: false },
  );
  if (result._tag === "Failure") throw commandError(result);
}

const engineSyncedAtom = Atom.make((get) => {
  const status = get(engineStatusAtom);
  return status.kind === "connected" && get(environmentSnapshot(status.environmentId)) !== null;
}).pipe(Atom.withLabel("engine-synced"));

type BoardProjects = ReadonlyArray<BoardProject<EnvironmentProject>> | Error | null;

/** The engine's projects that hold a board folder or failed to answer, null until the scan ends. */
export const boardProjectsAtom = Atom.make((get): BoardProjects => {
  const projects = get(environmentProjects.projectsAtom);
  if (get(engineSyncedAtom)) {
    const registry = get.registry;
    const holdsBoard = (project: EnvironmentProject) =>
      engineFiles(registry, project.environmentId)
        .list(project.workspaceRoot, BOARDS_DIR)
        .then(
          (entries) => entries !== null,
          (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
        );
    let current = true;
    get.addFinalizer(() => {
      current = false;
    });
    void (async () => {
      const outcomes = await inBatches(projects, READ_BATCH, holdsBoard);
      if (current) get.setSelf(foldBoardScan(projects, outcomes));
    })();
  }
  return Option.getOrNull(get.self<BoardProjects>());
}).pipe(Atom.withLabel("board-projects"));

export interface PairingState {
  readonly busy: boolean;
  readonly error: string | null;
}

export const pairingStateAtom = Atom.make<PairingState>({ busy: false, error: null }).pipe(
  Atom.keepAlive,
  Atom.withLabel("pairing-state"),
);

const isConnectionError = Schema.is(
  Schema.Union([ConnectionTransientError, ConnectionBlockedError]),
);

/** Validates the input before anything is sent or saved, then redeems it with the engine. */
export async function pair(registry: AtomRegistry.AtomRegistry, input: string) {
  let pairingUrl: string;
  try {
    ({ pairingUrl } = readPairingRequest(input));
  } catch (cause) {
    const error = cause instanceof Error ? cause.message : "That is not a pairing link.";
    registry.set(pairingStateAtom, { busy: false, error });
    return;
  }
  registry.set(pairingStateAtom, { busy: true, error: null });
  const result = await runAtomCommand(registry, connectPairingUrl, pairingUrl, {
    reportFailure: false,
  });
  const failure = result._tag === "Failure" ? squashAtomCommandFailure(result) : null;
  registry.set(pairingStateAtom, {
    busy: false,
    error:
      failure === null
        ? null
        : pairingErrorText(isConnectionError(failure) ? failure.reason : null),
  });
}

/** What the pairing field holds, typed or filled in from a deep link. */
export const pairingInputAtom = Atom.make("").pipe(Atom.keepAlive, Atom.withLabel("pairing-input"));

// The launch link stays the initial URL for the whole process, and its one-time code may be spent.
let launchLinkRead = false;

/** Deleting the push token makes the PC's next send find it dead and drop this phone's row. A build without Firebase has none. */
export async function unpair(registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) {
  launchLinkRead = true;
  registry.set(pairingInputAtom, "");
  const removed = await runAtomCommand(registry, environmentCatalog.remove, environmentId);
  if (removed._tag === "Failure") return;
  await Notifications.unregisterForNotificationsAsync().catch(() => undefined);
}

/**
 * Fills an empty pairing field from an `agentboard-phone://pair` link while it is mounted. Any app
 * can open the scheme, so the user still taps Pair. Other links, such as the dev client's, are ignored.
 */
export const deepLinkPairingAtom = Atom.make((get) => {
  const registry = get.registry;
  const offer = (url: string | null | undefined) => {
    if (url && parseUrl(url)?.host === "pair" && registry.get(pairingInputAtom) === "") {
      registry.set(pairingInputAtom, url);
    }
  };
  const subscription = Linking.addEventListener("url", ({ url }) => offer(url));
  get.addFinalizer(() => subscription.remove());
  if (launchLinkRead) return;
  launchLinkRead = true;
  void Linking.getInitialURL().then(offer);
}).pipe(Atom.withLabel("deep-link-pairing"));
