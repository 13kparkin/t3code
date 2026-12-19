import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import type { AtomRegistry } from "effect/reactivity";

import { serverEnvironment } from "../state/server";

/** Asks the engine to probe every enabled provider's usage limits again, not to serve its cache. */
export const limitsCommand =
  (registry: AtomRegistry.AtomRegistry) => (environmentId: EnvironmentId) =>
    runAtomCommand(
      registry,
      serverEnvironment.refreshProviders,
      { environmentId, input: { limitsOnly: true, fresh: true } },
      { reportFailure: false },
    );
