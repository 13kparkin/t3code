import { createAuthEnvironmentAtoms } from "@t3tools/client-runtime/state/auth";
import { executeConnectedEnvironmentHttpRequest } from "@t3tools/client-runtime/state/environmentHttpAuth";
import { createEnvironmentCommand } from "@t3tools/client-runtime/state/runtime";
import * as Effect from "effect/Effect";

import { connectionAtomRuntime } from "../connection/runtime";

export const authEnvironment = createAuthEnvironmentAtoms(connectionAtomRuntime);

/** The engine's public T3 Connect tunnel hostname, missing while it has no tunnel. */
export const readTunnelHostname = createEnvironmentCommand(connectionAtomRuntime, {
  label: "board:settings:read-tunnel-hostname",
  execute: (_input: null) =>
    executeConnectedEnvironmentHttpRequest({
      group: "connect",
      method: "GET",
      url: (urls) => urls.linkState(),
      timeoutMs: 8_000,
      request: ({ client, headers }) => client.linkState({ headers }),
    }).pipe(Effect.map((state) => state.tunnelHostname)),
});
