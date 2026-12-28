import type { EnvironmentRegistry, PreparedConnection } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type * as Effect from "effect/Effect";
import type { HttpClient } from "effect/http";
import type { AtomRegistry } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { createSpeechAtoms, errorText, modelInstalled } from "./speechAtoms";

const speech = createSpeechAtoms(connectionAtomRuntime);

export const runSpeech = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  use: (
    prepared: PreparedConnection,
  ) => Effect.Effect<A, E, HttpClient.HttpClient | EnvironmentRegistry.EnvironmentRegistry>,
): Promise<A> => speech.runSpeech(registry, environmentId, use);

export const speechStatusAtom = speech.speechStatusAtom;
export const readSpeechStatus = speech.readSpeechStatus;
export const speechCheckAtom = speech.speechCheckAtom;
export const speechInstallAtom = speech.speechInstallAtom;
export const installSpeechModel = speech.installSpeechModel;
export { errorText, modelInstalled };
