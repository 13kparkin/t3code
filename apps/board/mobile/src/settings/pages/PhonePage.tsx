import { failureText } from "@agent-board/app/settings/failureText";
import {
  isPhone,
  PHONE_LABEL,
  phoneEndpoint,
  phonePairingUrl,
  tunnelBaseUrl,
} from "@agent-board/app/settings/phonePairing";
import { PALETTE } from "@agent-board/app/theme/tokens";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { AuthSessionId, EnvironmentId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { AsyncResult } from "effect/reactivity";
import { useContext, useState } from "react";
import { Linking, Pressable, Share, StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import {
  authEnvironment,
  boundToPhoneAtom,
  engineStatusAtom,
  readTunnelHostname,
  serverEnvironment,
  unpair,
} from "../../connection/engine";
import type { EngineStatus } from "../../connection/status";
import { type PushState, pushStateAtom, turnOff, turnOn } from "../../notifications/register";
import { styles } from "../../styles";
import { DesktopOnlyNotice } from "../ui/DesktopOnlyNotice";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";

type PairedStatus = Extract<EngineStatus, { environmentId: unknown }>;
type PairingRoute = "local" | "anywhere";

const DOT = {
  connecting: PALETTE["amber-400"],
  reconnecting: PALETTE["amber-400"],
  connected: PALETTE["emerald-400"],
  refused: PALETTE["red-400"],
} satisfies Record<PairedStatus["kind"], string>;

const STATE = {
  connecting: "Connecting",
  reconnecting: "Reconnecting",
  connected: "Connected",
  refused: "Refused",
} satisfies Record<PairedStatus["kind"], string>;

const NO_TUNNEL =
  "The engine has no T3 Connect address. Turn on T3 Connect with t3 up --connect, then try again.";

function pushStateText(state: PushState) {
  switch (state.kind) {
    case "no-firebase":
      return "Notifications are off in this build. It was built without a Firebase google-services.json, so it cannot get a push token. Build it with AGENT_BOARD_PHONE_GOOGLE_SERVICES_FILE set to that file's path.";
    case "working":
      return "Checking notifications…";
    case "off":
      return "Notifications are off. Turn them on to hear from your boards while the Agent Board desktop app runs.";
    case "on":
      return "Notifications are on. Your PC knows this phone from .agentboard/phones.json in each board's project.";
    case "denied":
      return "Android blocks notifications for Agent Board, so this phone is not registered. Allow them in Android settings, then turn them on here.";
    case "failed":
      return `Notifications did not change: ${state.detail}`;
  }
}

function PairedPhonesSections({ environmentId }: { environmentId: EnvironmentId }) {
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
                        phoneStyles.compactButton,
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
                phoneStyles.compactButton,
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
                phoneStyles.compactButton,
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
            <AppText selectable style={phoneStyles.linkText}>
              {created.url}
            </AppText>
            <Pressable
              accessibilityRole="button"
              style={[styles.quietButton, phoneStyles.compactButton]}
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

export function PhonePage() {
  const registry = useContext(RegistryContext);
  const status = useAtomValue(engineStatusAtom);
  const bound = AsyncResult.getOrElse(useAtomValue(boundToPhoneAtom), () => null);
  const pushState = useAtomValue(pushStateAtom);
  const canOn =
    pushState.kind === "off" || pushState.kind === "denied" || pushState.kind === "failed";
  const canOff = pushState.kind === "on" || pushState.kind === "failed";

  return (
    <View style={phoneStyles.container}>
      {"environmentId" in status && (
        <Section title="This phone">
          <Row
            title={status.label}
            description={
              status.kind === "refused"
                ? status.detail
                : bound === null
                  ? undefined
                  : `Bound to this phone: ${bound ? "yes" : "no"}${bound ? "" : ". Unpair, then pair again over Tailscale or From anywhere to bind it."}`
            }
            first
            control={
              <View style={phoneStyles.statePill} accessibilityLiveRegion="polite">
                <View style={[styles.dot, { backgroundColor: DOT[status.kind] }]} />
                <AppText style={styles.muted}>{STATE[status.kind]}</AppText>
              </View>
            }
          >
            <Pressable
              accessibilityRole="button"
              style={status.kind === "refused" ? styles.button : styles.quietButton}
              onPress={() => void unpair(registry, status.environmentId)}
            >
              <AppText style={status.kind === "refused" ? styles.buttonText : undefined}>
                {status.kind === "refused" ? "Pair again" : "Unpair"}
              </AppText>
            </Pressable>
          </Row>
        </Section>
      )}

      <Section title="Notifications">
        <Row title="Push notifications" first>
          <AppText
            style={pushState.kind === "failed" ? styles.error : styles.muted}
            accessibilityLiveRegion="polite"
          >
            {pushStateText(pushState)}
          </AppText>
          {pushState.kind === "denied" && (
            <Pressable
              accessibilityRole="button"
              style={styles.button}
              onPress={() => void Linking.openSettings()}
            >
              <AppText style={styles.buttonText}>Open Android settings</AppText>
            </Pressable>
          )}
          {canOn && (
            <Pressable
              accessibilityRole="button"
              style={pushState.kind === "denied" ? styles.quietButton : styles.button}
              onPress={() => void turnOn(registry)}
            >
              <AppText style={pushState.kind === "denied" ? undefined : styles.buttonText}>
                Turn on
              </AppText>
            </Pressable>
          )}
          {canOff && (
            <Pressable
              accessibilityRole="button"
              style={styles.quietButton}
              onPress={() => void turnOff(registry)}
            >
              <AppText>Turn off</AppText>
            </Pressable>
          )}
        </Row>
      </Section>

      {status.kind === "connected" && <PairedPhonesSections environmentId={status.environmentId} />}

      <Section title="Desktop only">
        <DesktopOnlyNotice title="Network access" first />
        <DesktopOnlyNotice title="Windows firewall" />
        <DesktopOnlyNotice title="Notification key" />
        <DesktopOnlyNotice title="Send test notification" />
      </Section>
    </View>
  );
}

const phoneStyles = StyleSheet.create({
  container: { gap: 24 },
  statePill: { alignItems: "center", flexDirection: "row", gap: 6 },
  compactButton: { paddingHorizontal: 10, paddingVertical: 6 },
  linkText: { fontFamily: "monospace", fontSize: 12 },
});
