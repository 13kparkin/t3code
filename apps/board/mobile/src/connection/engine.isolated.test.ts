import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import { AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { unpair } from "./engine";

const fake = vi.hoisted(() => {
  const calls: string[] = [];
  return { calls };
});

vi.mock("react-native", () => ({ Linking: {} }));
vi.mock("expo-notifications", () => ({
  unregisterForNotificationsAsync: async () => void fake.calls.push("push token deleted"),
}));
vi.mock("./runtime", async () => {
  const { Atom } = await import("effect/reactivity");
  const Layer = await import("effect/Layer");
  return {
    connectionAtomRuntime: Atom.runtime(Layer.empty),
    environmentCatalog: {
      catalogValueAtom: Atom.make({ isReady: true, entries: new Map() }),
      remove: {
        label: "remove",
        run: (_registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) =>
          environmentId === "env-unsaved"
            ? Effect.fail("SecureStore write failed")
            : Effect.sync(() => void fake.calls.push(`removed ${environmentId}`)),
      },
    },
  };
});

it("Unpair forgets the engine, then deletes the push token so the PC drops this phone's row", async () => {
  fake.calls.length = 0;
  await unpair(AtomRegistry.make(), EnvironmentId.make("env-1"));
  expect(fake.calls).toEqual(["removed env-1", "push token deleted"]);
});

it("Unpair keeps the push token when the phone fails to forget the engine and stays paired", async () => {
  fake.calls.length = 0;
  await unpair(AtomRegistry.make(), EnvironmentId.make("env-unsaved"));
  expect(fake.calls).toEqual([]);
});
