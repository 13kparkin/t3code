import { createAuthEnvironmentAtoms } from "@t3tools/client-runtime/state/auth";

import { connectionAtomRuntime } from "../connection/runtime";
import { createReadTunnelHostname } from "../settings/phonePairing";

export const authEnvironment = createAuthEnvironmentAtoms(connectionAtomRuntime);

/** The engine's public T3 Connect tunnel hostname, missing while it has no tunnel. */
export const readTunnelHostname = createReadTunnelHostname(connectionAtomRuntime);
