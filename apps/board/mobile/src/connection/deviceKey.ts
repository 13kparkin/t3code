import { DpopProof } from "@t3tools/client-runtime/relay";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import { requireNativeModule } from "expo";
import * as ExpoCrypto from "expo-crypto";

interface BoardDeviceKey {
  /** The 65-byte uncompressed P-256 point of the Keystore key, made on first use. */
  publicKey(): Promise<Uint8Array>;
  /** ES256 over the signing input, as the raw 64-byte `r‖s` pair. */
  sign(signingInput: Uint8Array): Promise<Uint8Array>;
}

const native = requireNativeModule<BoardDeviceKey>("BoardDeviceKey");

const loadKey = Effect.tryPromise({
  try: () => native.publicKey(),
  catch: (cause) =>
    new DpopProof.DpopProofError({ message: "Could not load the device key.", cause }),
}).pipe(
  Effect.map((point): DpopProof.DpopProofKey => ({
    publicJwk: {
      kty: "EC",
      crv: "P-256",
      x: Base64Url.encode(point.slice(1, 33)),
      y: Base64Url.encode(point.slice(33, 65)),
    },
    sign: (signingInput) =>
      Effect.tryPromise({
        try: () => native.sign(signingInput),
        catch: (cause) =>
          new DpopProof.DpopProofError({ message: "Could not sign with the device key.", cause }),
      }),
  })),
);

// Hermes has no SubtleCrypto; the proof's thumbprint and `ath` hash through expo-crypto.
const digest = (algorithm: Digest.Algorithm, data: Uint8Array) =>
  algorithm.name === "SHA-256"
    ? Effect.promise(
        async () =>
          new Uint8Array(
            await ExpoCrypto.digest(ExpoCrypto.CryptoDigestAlgorithm.SHA256, Uint8Array.from(data)),
          ),
      )
    : Effect.die(new Error(`Unsupported digest ${algorithm.name}.`));

/** Signs every session proof with the Keystore key, so the engine binds the session to this phone. */
export const layer = DpopProof.layerSigner({
  // Only labels key-load errors; client-runtime has no literal for the Android Keystore.
  keyStore: "expo-secure-store",
  loadOrCreateKey: loadKey,
}).pipe(
  Layer.provide(
    Layer.succeed(
      Digest.Digest,
      Digest.Digest.of({
        digest,
        digestHex: (algorithm, data) => Effect.map(digest(algorithm, data), Hex.encode),
      }),
    ),
  ),
);
