import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Atom, type AtomRegistry } from "effect/reactivity";
import * as Application from "expo-application";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

import {
  boardProjectsAtom,
  engineFiles,
  engineStatusAtom,
  writeEngineFile,
} from "../connection/engine";
import { nextPhones, PHONES_PATH, type PhoneRow } from "@agent-board/app/domain/phones";
import { CHANNEL } from "./routes";

export type PushState =
  | { readonly kind: "no-firebase" | "working" | "off" | "on" | "denied" }
  | { readonly kind: "failed"; readonly detail: string };

// The user's choice lives on the phone: a project that missed Turn off must not turn it back on.
const ENABLED_KEY = "agentboard.push-enabled";
const FIREBASE = Constants.expoConfig?.extra?.firebase === true;

export const pushStateAtom = Atom.make<PushState>({
  kind: FIREBASE ? "working" : "no-firebase",
}).pipe(Atom.keepAlive, Atom.withLabel("phone-push-state"));

interface Target {
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string;
}

/** Every board project gets the row, so any board the desktop shows can reach the phone. */
const targetsAtom = Atom.make((get): ReadonlyArray<Target> | Error | null => {
  const projects = get(boardProjectsAtom);
  if (projects === null || projects instanceof Error) return projects;
  return projects.flatMap(({ project, error }) =>
    error === null && project.archivedAt == null
      ? [{ environmentId: project.environmentId, workspaceRoot: project.workspaceRoot }]
      : [],
  );
}).pipe(Atom.withLabel("phone-push-targets"));

// The board scan sets a new array on every project change, so the sync keys on the paths, not the array.
// A reconnect passes through null, so it syncs again.
const targetsKeyAtom = Atom.make((get) => {
  const targets = get(targetsAtom);
  if (targets === null || get(engineStatusAtom).kind !== "connected") return null;
  return targets instanceof Error ? `error:${targets.message}` : JSON.stringify(targets);
}).pipe(Atom.withLabel("phone-push-targets-key"));

// The Android ID outlives "Clear data", so a phone that registers again keeps one row.
const DEVICE_ID = Application.getAndroidId();

const phoneRow = (token: string): PhoneRow => ({
  deviceId: DEVICE_ID,
  token,
  name: Platform.OS === "android" ? Platform.constants.Model : Platform.OS,
  updatedAt: new Date().toISOString(),
});

async function tokenRow() {
  const token = await Notifications.getDevicePushTokenAsync();
  if (token.type !== "android") throw new Error(`No FCM token on ${token.type}.`);
  return phoneRow(token.data);
}

async function putRow(
  registry: AtomRegistry.AtomRegistry,
  targets: ReadonlyArray<Target>,
  row: PhoneRow | null,
) {
  for (const { environmentId, workspaceRoot } of targets) {
    const text = await engineFiles(registry, environmentId).read(workspaceRoot, PHONES_PATH);
    const contents = nextPhones(text, DEVICE_ID, row);
    if (contents === null) continue;
    await writeEngineFile(registry, environmentId, {
      cwd: workspaceRoot,
      relativePath: PHONES_PATH,
      contents,
    });
  }
}

async function run(registry: AtomRegistry.AtomRegistry, step: () => Promise<PushState>) {
  registry.set(pushStateAtom, { kind: "working" });
  try {
    registry.set(pushStateAtom, await step());
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    registry.set(pushStateAtom, { kind: "failed", detail });
  }
}

const boardTargets = (registry: AtomRegistry.AtomRegistry) => {
  const targets = registry.get(targetsAtom);
  if (targets instanceof Error) throw targets;
  if (targets === null || targets.length === 0) {
    throw new Error("No project on this PC has a board to register with.");
  }
  return targets;
};

export const turnOn = (registry: AtomRegistry.AtomRegistry) =>
  run(registry, async () => {
    const targets = boardTargets(registry);
    // Android 13 shows the permission prompt only once the app has a channel.
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: "Board alerts",
      importance: Notifications.AndroidImportance.HIGH,
    });
    const existing = await Notifications.getPermissionsAsync();
    const permission =
      existing.granted || !existing.canAskAgain
        ? existing
        : await Notifications.requestPermissionsAsync();
    if (!permission.granted) return { kind: "denied" };
    await putRow(registry, targets, await tokenRow());
    await SecureStore.setItemAsync(ENABLED_KEY, "1");
    return { kind: "on" };
  });

export const turnOff = (registry: AtomRegistry.AtomRegistry) =>
  run(registry, async () => {
    await SecureStore.deleteItemAsync(ENABLED_KEY);
    await putRow(registry, boardTargets(registry), null);
    return { kind: "off" };
  });

async function resync(
  registry: AtomRegistry.AtomRegistry,
  targets: ReadonlyArray<Target>,
): Promise<PushState> {
  if ((await SecureStore.getItemAsync(ENABLED_KEY)) !== "1") {
    await putRow(registry, targets, null);
    return { kind: "off" };
  }
  // Android settings can take the permission back while the app is closed.
  if (!(await Notifications.getPermissionsAsync()).granted) {
    await SecureStore.deleteItemAsync(ENABLED_KEY);
    await putRow(registry, targets, null);
    return { kind: "denied" };
  }
  await putRow(registry, targets, await tokenRow());
  return { kind: "on" };
}

/** Mounted while the tabs show. FCM can rotate the token at any time, and the old one stops working. */
export const pushSyncAtom = Atom.make((get) => {
  if (!FIREBASE || get(targetsKeyAtom) === null) return;
  const registry = get.registry;
  const targets = registry.get(targetsAtom) ?? [];
  if (targets instanceof Error) {
    registry.set(pushStateAtom, { kind: "failed", detail: targets.message });
    return;
  }
  void run(registry, () => resync(registry, targets));
  const subscription = Notifications.addPushTokenListener((token) => {
    if (token.type !== "android" || registry.get(pushStateAtom).kind !== "on") return;
    void run(registry, async () => {
      await putRow(registry, targets, phoneRow(token.data));
      return { kind: "on" };
    });
  });
  get.addFinalizer(() => subscription.remove());
}).pipe(Atom.withLabel("phone-push-sync"));
