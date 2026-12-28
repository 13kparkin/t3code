import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { AtomRegistry } from "effect/reactivity";

import { serverEnvironment } from "../state/server";

/** Asks the engine to probe every enabled provider's usage limits again; an automatic ask lets providers reuse a recent read. */
export const limitsCommand =
  (registry: AtomRegistry.AtomRegistry, automatic = false) =>
  (environmentId: EnvironmentId) =>
    runAtomCommand(
      registry,
      serverEnvironment.refreshProviders,
      // packages/contracts/src/rpc.ts: set `fresh` only for a user's refresh.
      { environmentId, input: { limitsOnly: true, fresh: !automatic } },
      { reportFailure: false },
    );
