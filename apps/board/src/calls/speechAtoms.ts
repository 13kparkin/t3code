import {
  EnvironmentRegistry,
  EnvironmentSupervisor,
  type PreparedConnection,
} from "@t3tools/client-runtime/connection";
import {
  getEnvironmentSpeechStatus,
  installEnvironmentSpeechModel,
} from "@t3tools/client-runtime/voice-input";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentSpeechStatus } from "@t3tools/contracts/speech";
import * as Effect from "effect/Effect";
import type { HttpClient } from "effect/http";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Atom, AtomRegistry } from "effect/reactivity";

export const modelInstalled = (status: EnvironmentSpeechStatus | null) =>
  status?.supported === true && status.state !== "missing-model";

export const errorText = (cause: unknown) =>
  // Electron puts its own prefix before a main-process handler's error.
  (cause instanceof Error ? cause.message : String(cause)).replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    "",
  );

export type SpeechInstall =
  | { readonly status: "idle" | "installing" }
  | { readonly status: "failed"; readonly message: string };

/** Builds speech status and install atoms bound to one client connection runtime. */
export function createSpeechAtoms<R, RE>(
  runtime: Atom.AtomRuntime<
    EnvironmentRegistry.EnvironmentRegistry | HttpClient.HttpClient | R,
    RE
  >,
) {
  async function runSpeech<A, E>(
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentId,
    use: (
      prepared: PreparedConnection,
    ) => Effect.Effect<A, E, HttpClient.HttpClient | EnvironmentRegistry.EnvironmentRegistry>,
  ): Promise<A> {
    const run = <B, F>(
      effect: Effect.Effect<B, F, HttpClient.HttpClient | EnvironmentRegistry.EnvironmentRegistry>,
    ) =>
      Effect.runPromise(
        AtomRegistry.getResult(registry, runtime).pipe(
          Effect.flatMap((context) => Effect.provide(effect, context)),
        ),
      );
    // Read from the supervisor itself, since the session's atom is empty until a view mounts it.
    const prepared = Option.getOrNull(
      await run(
        EnvironmentRegistry.EnvironmentRegistry.pipe(
          Effect.flatMap((environments) =>
            environments.run(
              environmentId,
              EnvironmentSupervisor.EnvironmentSupervisor.pipe(
                Effect.flatMap((supervisor) => SubscriptionRef.get(supervisor.prepared)),
              ),
            ),
          ),
        ),
      ),
    );
    if (prepared === null) throw new Error("The engine is not connected.");
    return run(use(prepared));
  }

  /** The engine's speech status as last read, by a transcription or the Voice page. */
  const speechStatusAtom = Atom.make<EnvironmentSpeechStatus | null>(null).pipe(
    Atom.keepAlive,
    Atom.withLabel("speech-status"),
  );

  async function readSpeechStatus(
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentId,
  ) {
    const status = await runSpeech(registry, environmentId, getEnvironmentSpeechStatus);
    registry.set(speechStatusAtom, status);
    return status;
  }

  /** Reads the status while something shows it. Holds why the read failed, or null. */
  const speechCheckAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): string | null => {
      void readSpeechStatus(get.registry, environmentId).then(
        () => get.setSelf(null),
        (cause) => get.setSelf(errorText(cause)),
      );
      return null;
    }).pipe(Atom.withLabel(`speech-check:${environmentId}`)),
  );

  /** Kept outside the Voice page, so leaving it does not lose a download that is still going. */
  const speechInstallAtom = Atom.make<SpeechInstall>({ status: "idle" }).pipe(
    Atom.keepAlive,
    Atom.withLabel("speech-install"),
  );

  /** Downloads the model and selects it, the way T3's voice setup does. */
  async function installSpeechModel(
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentId,
    modelId: string,
  ) {
    if (registry.get(speechInstallAtom).status === "installing") return;
    registry.set(speechInstallAtom, { status: "installing" });
    try {
      await runSpeech(registry, environmentId, (prepared) =>
        installEnvironmentSpeechModel(prepared, modelId),
      );
      const status = await readSpeechStatus(registry, environmentId);
      registry.set(
        speechInstallAtom,
        modelInstalled(status)
          ? { status: "idle" }
          : { status: "failed", message: "The download stopped before the model was installed." },
      );
    } catch (cause) {
      registry.set(speechInstallAtom, { status: "failed", message: errorText(cause) });
    }
  }

  return {
    runSpeech,
    speechStatusAtom,
    readSpeechStatus,
    speechCheckAtom,
    speechInstallAtom,
    installSpeechModel,
    modelInstalled,
    errorText,
  };
}
