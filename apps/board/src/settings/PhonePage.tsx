import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { AuthSessionId, EnvironmentId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { AsyncResult } from "effect/reactivity";
import { useContext, useState } from "react";

import { authEnvironment, readTunnelHostname } from "../state/auth";
import { serverEnvironment } from "../state/server";
import { buttonClass } from "./controls/buttonClass";
import { failureText } from "./failureText";
import { FirewallRow } from "./FirewallRow";
import { NetworkAccessRow } from "./NetworkAccessRow";
import {
  endpointPort,
  isPhone,
  PHONE_LABEL,
  phoneEndpoint,
  phonePairingUrl,
  tunnelBaseUrl,
} from "./phonePairing";
import { PairingLink } from "./PairingLink";
import { PhoneNotifications } from "./PhoneNotifications";
import { SettingsRow } from "./SettingsRow";
import { SettingsSection } from "./SettingsSection";

type PairingRoute = "local" | "anywhere";

const NO_TUNNEL =
  "The engine has no T3 Connect address. Turn on T3 Connect with t3 up --connect in WSL, sign in with the link it prints, then try again.";

export function PhonePage({ environmentId }: { environmentId: EnvironmentId }) {
  const registry = useContext(RegistryContext);
  const access = useAtomValue(authEnvironment.accessChanges({ environmentId, input: null }));
  const event = AsyncResult.getOrElse(access, () => null);
  const snapshot = event?.type === "snapshot" ? event.payload : null;
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const endpoint = phoneEndpoint(config?.directEndpoints);
  // The link stays in this page's memory only: never logged, stored, or written to a board file.
  const [created, setCreated] = useState<{
    id: string;
    baseUrl: string;
    url: string;
    expiresAt: number;
    route: PairingRoute;
  } | null>(null);
  const [pairing, setPairing] = useState<PairingRoute | null>(null);
  const [revoking, setRevoking] = useState<AuthSessionId | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // The engine drops the link once a phone uses it, and a local link dies with the address it was made on.
  const live =
    created !== null &&
    snapshot?.pairingLinks.some((link) => link.id === created.id) &&
    (created.route === "anywhere" || endpoint?.httpBaseUrl === created.baseUrl);
  const phones = snapshot?.clientSessions.filter(isPhone) ?? [];

  const pair = async (route: PairingRoute) => {
    setPairing(route);
    setFailure(null);
    let baseUrl = endpoint?.httpBaseUrl;
    if (route === "anywhere") {
      const tunnel = await runAtomCommand(
        registry,
        readTunnelHostname,
        { environmentId, input: null },
        { reportFailure: false },
      );
      if (tunnel._tag !== "Success" || tunnel.value === undefined) {
        setPairing(null);
        setFailure(tunnel._tag === "Success" ? NO_TUNNEL : failureText(tunnel));
        return;
      }
      baseUrl = tunnelBaseUrl(tunnel.value);
    }
    if (baseUrl === undefined) {
      setPairing(null);
      return;
    }
    const result = await runAtomCommand(
      registry,
      authEnvironment.createPairingCredential,
      { environmentId, input: { label: PHONE_LABEL } },
      { reportFailure: false },
    );
    setPairing(null);
    if (result._tag === "Success") {
      // The page shows only the newest link, so the one it replaces stops working too.
      if (created !== null) {
        void runAtomCommand(
          registry,
          authEnvironment.revokePairingLink,
          { environmentId, input: { id: created.id } },
          { reportFailure: false },
        );
      }
      setCreated({
        id: result.value.id,
        baseUrl,
        url: phonePairingUrl(baseUrl, result.value.credential),
        expiresAt: DateTime.toEpochMillis(result.value.expiresAt),
        route,
      });
    } else setFailure(failureText(result));
  };

  const revoke = async (sessionId: AuthSessionId) => {
    setRevoking(sessionId);
    setFailure(null);
    const result = await runAtomCommand(
      registry,
      authEnvironment.revokeClient,
      { environmentId, input: { sessionId } },
      { reportFailure: false },
    );
    setRevoking(null);
    if (result._tag !== "Success") setFailure(failureText(result));
  };

  const pairButtonText = (route: PairingRoute, idle: string) =>
    pairing === route ? "Creating…" : live && created.route === route ? "New link" : idle;
  const linkFor = (route: PairingRoute) =>
    live &&
    created.route === route && (
      <PairingLink
        key={created.id}
        url={created.url}
        expiresAt={created.expiresAt}
        onFailure={setFailure}
      />
    );

  return (
    <div className="flex flex-col gap-6">
      <SettingsSection
        title="Pair a phone"
        note="Open Agent Board on the phone and scan the code, or paste the link. The link works once."
      >
        <NetworkAccessRow />
        <SettingsRow
          title="Pairing link"
          description={
            config === null
              ? "Reading the engine's addresses."
              : endpoint === undefined
                ? "The engine listens only on this PC, so a phone cannot reach it. Turn on Network access above."
                : endpoint.kind === "lan"
                  ? "Makes a one-time link through the engine. It works only on this network, so to use the phone away from it, use Pair from anywhere below. On this local network address the link and the phone's session travel unencrypted. A Tailscale address encrypts them."
                  : "Makes a one-time link through the engine. It works only over your Tailscale network, so to use the phone without Tailscale, use Pair from anywhere below."
          }
          control={
            <button
              type="button"
              disabled={pairing !== null || endpoint === undefined}
              onClick={() => void pair("local")}
              className={buttonClass}
            >
              {pairButtonText("local", "Pair a phone")}
            </button>
          }
        >
          {linkFor("local")}
        </SettingsRow>
        <SettingsRow
          title="From anywhere"
          description="Makes a one-time link on the engine's T3 Connect address, which the phone reaches from any network. It needs T3 Connect turned on for the engine. The link and the phone's session are encrypted on the way to Cloudflare's edge and on through its tunnel to this PC, but not end to end."
          control={
            <button
              type="button"
              disabled={pairing !== null}
              onClick={() => void pair("anywhere")}
              className={buttonClass}
            >
              {pairButtonText("anywhere", "Pair from anywhere")}
            </button>
          }
        >
          {linkFor("anywhere")}
        </SettingsRow>
        {failure !== null && (
          <p role="alert" className="px-3 py-2.5 text-xs break-words text-red-400">
            {failure}
          </p>
        )}
        {endpoint !== undefined && <FirewallRow port={endpointPort(endpoint.httpBaseUrl)} />}
      </SettingsSection>
      <SettingsSection title="Paired phones">
        {AsyncResult.isFailure(access) ? (
          <p role="alert" className="px-3 py-2.5 text-red-400">
            The engine did not list its sessions. This board's session may not manage access.
          </p>
        ) : snapshot === null ? (
          <p className="px-3 py-2.5 text-faint">Reading the engine's sessions.</p>
        ) : phones.length === 0 ? (
          <p className="px-3 py-2.5 text-faint">No phone is paired.</p>
        ) : (
          phones.map((phone) => (
            <SettingsRow
              key={phone.sessionId}
              title={phone.client.label ?? "Phone"}
              description={
                phone.connected
                  ? "Connected"
                  : phone.lastConnectedAt === null
                    ? "Never connected"
                    : `Last connected ${new Date(DateTime.toEpochMillis(phone.lastConnectedAt)).toLocaleString()}`
              }
              control={
                <button
                  type="button"
                  disabled={revoking === phone.sessionId}
                  onClick={() => void revoke(phone.sessionId)}
                  className={buttonClass}
                >
                  {revoking === phone.sessionId ? "Revoking…" : "Revoke"}
                </button>
              }
            />
          ))
        )}
      </SettingsSection>
      <PhoneNotifications />
    </div>
  );
}
