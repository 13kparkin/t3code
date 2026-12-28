import type { EnvironmentRegistry } from "@t3tools/client-runtime/connection";
import { executeConnectedEnvironmentHttpRequest } from "@t3tools/client-runtime/state/environmentHttpAuth";
import { createEnvironmentCommand } from "@t3tools/client-runtime/state/runtime";
import type { AuthClientSession } from "@t3tools/contracts/auth";
import type { ServerDirectEndpoint } from "@t3tools/contracts/server";
import { setPairingTokenOnUrl } from "@t3tools/shared/remote";
import * as Effect from "effect/Effect";
import type { HttpClient } from "effect/http";
import type { Atom } from "effect/reactivity";

/** The label the board's phone app gives its session when it pairs. */
export const PHONE_LABEL = "Agent Board phone";

/** The engine's address a phone can reach, Tailscale first. */
export const phoneEndpoint = (endpoints: ReadonlyArray<ServerDirectEndpoint> | undefined) =>
  endpoints?.find((entry) => entry.kind === "tailnet") ??
  endpoints?.find((entry) => entry.kind === "lan");

/** The port an endpoint listens on, with the scheme's default when the URL names none. */
export const endpointPort = (httpBaseUrl: string) => {
  const url = new URL(httpBaseUrl);
  return url.port === "" ? (url.protocol === "https:" ? 443 : 80) : Number(url.port);
};

/** The engine's T3 Connect address, which any network reaches. */
export const tunnelBaseUrl = (tunnelHostname: string) =>
  new URL(`https://${tunnelHostname}`).origin;

/** T3's one-time `/pair` link, the same one its Connections page gives. */
export function phonePairingUrl(httpBaseUrl: string, credential: string) {
  const url = new URL(httpBaseUrl);
  url.pathname = "/pair";
  return setPairingTokenOnUrl(url, credential).toString();
}

// Phones paired before the app sent its device type are known only by the label.
export const isPhone = (session: AuthClientSession) =>
  session.client.label === PHONE_LABEL ||
  session.client.deviceType === "mobile" ||
  session.client.deviceType === "tablet";

/** Reads the engine's public T3 Connect tunnel hostname, missing while it has no tunnel. */
export const createReadTunnelHostname = <R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | HttpClient.HttpClient | R, E>,
) =>
  createEnvironmentCommand(runtime, {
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
