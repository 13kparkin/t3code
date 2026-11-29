import { AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { type PushState, pushStateAtom, pushSyncAtom, turnOn } from "./register";

const fake = vi.hoisted(() => ({
  saved: new Map<string, string>(),
  files: new Map<string, string>(),
  granted: true,
  writeFails: false,
}));

vi.mock("react-native", () => ({ Platform: { OS: "android", constants: { Model: "Pixel" } } }));
vi.mock("expo-application", () => ({ getAndroidId: () => "device-1" }));
vi.mock("expo-constants", () => ({ default: { expoConfig: { extra: { firebase: true } } } }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => fake.saved.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void fake.saved.set(key, value),
  deleteItemAsync: async (key: string) => void fake.saved.delete(key),
}));
vi.mock("expo-notifications", () => ({
  AndroidImportance: { HIGH: 4 },
  setNotificationChannelAsync: async () => null,
  getPermissionsAsync: async () => ({ granted: fake.granted, canAskAgain: false }),
  requestPermissionsAsync: async () => ({ granted: fake.granted, canAskAgain: false }),
  getDevicePushTokenAsync: async () => ({ type: "android", data: "token-1" }),
  addPushTokenListener: () => ({ remove: () => undefined }),
}));
vi.mock("../connection/engine", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    boardProjectsAtom: Atom.make([
      {
        project: { environmentId: "env", workspaceRoot: "/repo", archivedAt: null },
        error: null,
      },
    ]),
    engineStatusAtom: Atom.make({ kind: "connected" }),
    engineFiles: () => ({ read: async (cwd: string) => fake.files.get(cwd) ?? null }),
    writeEngineFile: async (
      _registry: AtomRegistry.AtomRegistry,
      _environmentId: string,
      input: { cwd: string; contents: string },
    ) => {
      if (fake.writeFails) throw new Error("engine refused the write");
      fake.files.set(input.cwd, input.contents);
    },
  };
});

function setup(state: { saved?: Record<string, string>; granted?: boolean; writeFails?: boolean }) {
  fake.saved = new Map(Object.entries(state.saved ?? {}));
  fake.files = new Map();
  fake.granted = state.granted ?? true;
  fake.writeFails = state.writeFails ?? false;
  return AtomRegistry.make();
}

/** Resolves with the first push state after the current step leaves `working`. */
const settled = (registry: AtomRegistry.AtomRegistry) =>
  new Promise<PushState>((resolve) => {
    const cancel = registry.subscribe(pushStateAtom, (state) => {
      if (state.kind === "working") return;
      cancel();
      resolve(state);
    });
  });

it("Turn on saves the flag only after the row is written", async () => {
  const registry = setup({ writeFails: true });
  await turnOn(registry);
  expect(registry.get(pushStateAtom)).toEqual({
    kind: "failed",
    detail: "engine refused the write",
  });
  expect([...fake.saved.keys()]).toEqual([]);

  fake.writeFails = false;
  await turnOn(registry);
  expect(registry.get(pushStateAtom)).toEqual({ kind: "on" });
  expect([...fake.saved.keys()]).toEqual(["agentboard.push-enabled"]);
});

it("a resync that finds the permission revoked clears the flag and the row", async () => {
  const registry = setup({ saved: { "agentboard.push-enabled": "1" }, granted: false });
  fake.files.set(
    "/repo",
    JSON.stringify([{ deviceId: "device-1", token: "t", name: "Pixel", updatedAt: "x" }]),
  );
  const done = settled(registry);
  const unmount = registry.mount(pushSyncAtom);
  expect(await done).toEqual({ kind: "denied" });
  unmount();
  expect([...fake.saved.keys()]).toEqual([]);
  expect(fake.files.get("/repo")).toBe("[]\n");
});
