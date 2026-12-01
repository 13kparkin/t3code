import type { AuthClientSession, ServerDirectEndpoint } from "@t3tools/contracts";
import { setPairingTokenOnUrl } from "@t3tools/shared/remote";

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
