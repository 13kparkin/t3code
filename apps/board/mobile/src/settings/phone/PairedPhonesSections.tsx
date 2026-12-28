import { failureText } from "@agent-board/app/settings/failureText";
import {
  isPhone,
  PHONE_LABEL,
  phoneEndpoint,
  phonePairingUrl,
  tunnelBaseUrl,
} from "@agent-board/app/settings/phonePairing";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { AuthSessionId, EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { AsyncResult } from "effect/reactivity";
import { useContext, useState } from "react";
import { Pressable, Share, StyleSheet } from "react-native";

import { AppText } from "../../AppText";
import { authEnvironment, readTunnelHostname, serverEnvironment } from "../../connection/engine";
import { styles } from "../../styles";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";

type PairingRoute = "local" | "anywhere";

const NO_TUNNEL =
  "The engine has no T3 Connect address. Turn on T3 Connect with t3 up --connect, then try again.";

export function PairedPhonesSections({ environmentId }: { environmentId: EnvironmentId }) {
  const registry = useContext(RegistryContext);
  const access = useAtomValue(authEnvironment.accessChanges({ environmentId, input: null }));
  const event = AsyncResult.getOrElse(access, () => null);
  const snapshot = event?.type === "snapshot" ? event.payload : null;
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const endpoint = phoneEndpoint(config?.directEndpoints);
  // The pairing link stays in component state only: never logged, stored, or placed in an atom.
  const [created, setCreated] = useState<{
    id: string;
    url: string;
    route: PairingRoute;
  } | null>(null);
  const [pairing, setPairing] = useState<PairingRoute | null>(null);
  const [revoking, setRevoking] = useState<AuthSessionId | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const phones = snapshot?.clientSessions.filter(isPhone) ?? [];
  const linkLive =
    created !== null && (snapshot?.pairingLinks.some((link) => link.id === created.id) ?? true);

  const createLink = async (route: PairingRoute) => {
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
      setFailure("The engine has no LAN or Tailscale endpoint to share.");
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
        url: phonePairingUrl(baseUrl, result.value.credential),
        route,
      });
    } else {
      setFailure(failureText(result));
    }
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

  return (
    <>
      <Section title="Paired phones">
        {AsyncResult.isFailure(access) ? (
          <Row
            title="Access refused"
            description="The engine did not list its sessions. This phone's session may not manage access."
            first
          />
        ) : phones.length === 0 ? (
          <Row
            title="No phones listed"
            description="Paired phones appear here once the engine reports its sessions."
            first
          />
        ) : (
          phones.map((session, index) => {
            const label = session.client.label ?? PHONE_LABEL;
            const statusText = session.connected
              ? "Connected"
              : session.lastConnectedAt === null
                ? "Offline"
                : `Last connected ${DateTime.formatIsoDateUtc(session.lastConnectedAt)}`;
            return (
              <Row
                key={session.sessionId}
                title={label}
                description={statusText}
                first={index === 0}
                control={
                  session.current ? (
                    <AppText style={styles.tag}>This phone</AppText>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      disabled={revoking === session.sessionId}
                      style={[
                        styles.quietButton,
                        pairedStyles.compactButton,
                        revoking === session.sessionId && styles.disabled,
                      ]}
                      onPress={() => void revoke(session.sessionId)}
                    >
                      <AppText style={styles.small}>
                        {revoking === session.sessionId ? "Revoking…" : "Revoke"}
                      </AppText>
                    </Pressable>
                  )
                }
              />
            );
          })
        )}
      </Section>

      <Section
        title="Pair another phone"
        note="Open Agent Board on the other phone and paste or share the one-time link."
      >
        <Row
          title="Local or Tailscale"
          description={endpoint?.httpBaseUrl ?? "No local or Tailscale endpoint reported."}
          first
          control={
            <Pressable
              accessibilityRole="button"
              disabled={pairing !== null || endpoint === undefined}
              style={[
                styles.quietButton,
                pairedStyles.compactButton,
                (pairing !== null || endpoint === undefined) && styles.disabled,
              ]}
              onPress={() => void createLink("local")}
            >
              <AppText style={styles.small}>
                {pairing === "local" ? "Creating…" : "Pair a phone"}
              </AppText>
            </Pressable>
          }
        />
        <Row
          title="From anywhere"
          description="Uses the engine's T3 Connect tunnel."
          control={
            <Pressable
              accessibilityRole="button"
              disabled={pairing !== null}
              style={[
                styles.quietButton,
                pairedStyles.compactButton,
                pairing !== null && styles.disabled,
              ]}
              onPress={() => void createLink("anywhere")}
            >
              <AppText style={styles.small}>
                {pairing === "anywhere" ? "Creating…" : "From anywhere"}
              </AppText>
            </Pressable>
          }
        />
        {linkLive && created !== null && (
          <Row
            title={created.route === "anywhere" ? "Tunnel pairing link" : "Local pairing link"}
            description="Valid once. Do not post publicly."
          >
            <AppText selectable style={pairedStyles.linkText}>
              {created.url}
            </AppText>
            <Pressable
              accessibilityRole="button"
              style={[styles.quietButton, pairedStyles.compactButton]}
              onPress={() => void Share.share({ message: created.url })}
            >
              <AppText style={styles.small}>Share</AppText>
            </Pressable>
          </Row>
        )}
        {failure !== null && (
          <Row title="Could not update phone access">
            <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
              {failure}
            </AppText>
          </Row>
        )}
      </Section>
    </>
  );
}

const pairedStyles = StyleSheet.create({
  compactButton: { paddingHorizontal: 10, paddingVertical: 6 },
  linkText: { fontFamily: "monospace", fontSize: 12 },
});
