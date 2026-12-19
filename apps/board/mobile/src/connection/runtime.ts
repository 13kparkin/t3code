import * as ClientState from "@t3tools/client-runtime/state/client-state";
import { Connection, ConnectionOnboarding } from "@t3tools/client-runtime/connection";
import { ManagedRelay } from "@t3tools/client-runtime/relay";
import { layerRemoteHttpClient } from "@t3tools/client-runtime/rpc";
import { createEnvironmentCatalogAtoms } from "@t3tools/client-runtime/state/connections";
import { PullRequestDiffLoader } from "@t3tools/client-runtime/state/pull-requests";
import { createRuntimeCommand } from "@t3tools/client-runtime/state/runtime";
import { ShellSnapshotLoader } from "@t3tools/client-runtime/state/shell";
import {
  BoundedThreadSnapshotLoader,
  ThreadHistoryController,
} from "@t3tools/client-runtime/state/threads";
import { RelayMobileClientId } from "@t3tools/contracts/relay";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Atom } from "effect/reactivity";
import * as Socket from "effect/socket/Socket";
import * as ExpoCrypto from "expo-crypto";

import * as DeviceKey from "./deviceKey";
import * as ConnectionPlatform from "./platform";

// client-runtime requires a relay client; a non-https URL gets the disabled one. Its signer is the
// device key, which onboarding also uses to bind each paired session to this phone.
const layerRelay = ManagedRelay.layer({
  relayUrl: "http://relay.invalid",
  clientId: RelayMobileClientId,
}).pipe(Layer.provideMerge(DeviceKey.layer));

const layerRuntime = layerRelay.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      layerRemoteHttpClient((input, init) => globalThis.fetch(input, init)),
      Socket.layerWebSocketConstructorGlobal,
    ),
  ),
);

const layerSnapshotLoader = Layer.mergeAll(
  BoundedThreadSnapshotLoader.layer,
  ShellSnapshotLoader.layer,
  ThreadHistoryController.layer,
  PullRequestDiffLoader.layer,
);

// Hermes has no WebCrypto, so ids come from expo-crypto.
const layerSecureRandom = Layer.succeed(
  SecureRandom.SecureRandom,
  SecureRandom.make(ExpoCrypto.getRandomBytes),
);

const layerClientState = ClientState.layer();

const layerConnection = layerClientState.pipe(
  Layer.provideMerge(layerSnapshotLoader),
  Layer.provideMerge(Connection.layer),
  Layer.provideMerge(Layer.mergeAll(layerRuntime, ConnectionPlatform.layer)),
  Layer.provideMerge(layerSecureRandom),
);

type ConnectionLayerSource =
  | typeof layerClientState
  | typeof Connection.layer
  | typeof layerSnapshotLoader
  | typeof layerRuntime
  | typeof ConnectionPlatform.layer
  | typeof layerSecureRandom;

export const connectionAtomRuntime: Atom.AtomRuntime<
  Layer.Success<ConnectionLayerSource>,
  Layer.Error<ConnectionLayerSource>
> = Atom.runtime(layerConnection);

export const environmentCatalog = createEnvironmentCatalogAtoms(connectionAtomRuntime);

export const connectPairingUrl = createRuntimeCommand(connectionAtomRuntime, {
  label: "phone:connection:connect-pairing-url",
  // A QR scan reports the same code many times, and the engine accepts it only once.
  concurrency: { mode: "singleFlight", key: (pairingUrl: string) => pairingUrl },
  execute: (pairingUrl: string) =>
    ConnectionOnboarding.ConnectionOnboarding.pipe(
      Effect.flatMap((onboarding) => onboarding.registerPairing({ pairingUrl })),
    ),
});
