import { type PickableInstance, signInPageUrl } from "@agent-board/app/providers/providers";
import { failureText } from "@agent-board/app/settings/failureText";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { type AtomCommandResult, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderAuthResponse } from "@t3tools/contracts/providerSetup";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { AsyncResult } from "effect/reactivity";
import { useContext, useState } from "react";
import { Linking, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../../AppText";
import { serverEnvironment } from "../../connection/engine";
import { styles } from "../../styles";
import { SecretInput } from "../ui/SecretInput";

const ACTIVE_PHASES: ReadonlySet<string> = new Set(["starting", "waiting", "verifying"]);

export function SignInSheet({
  environmentId,
  instance,
  visible,
  onClose,
}: {
  environmentId: EnvironmentId;
  instance: PickableInstance;
  visible: boolean;
  onClose: () => void;
}) {
  const registry = useContext(RegistryContext);
  const instanceId = ProviderInstanceId.make(instance.instanceId);
  const auth = AsyncResult.getOrElse(
    useAtomValue(serverEnvironment.providerAuthState({ environmentId, input: { instanceId } })),
    () => null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (command: () => Promise<AtomCommandResult<unknown, unknown>>) => {
    setBusy(true);
    setError(null);
    const result = await command();
    setBusy(false);
    if (result._tag !== "Success") {
      const message = failureText(result);
      setError(message);
      return message;
    }
    return null;
  };

  const start = () =>
    act(() =>
      runAtomCommand(
        registry,
        serverEnvironment.startProviderAuth,
        { environmentId, input: { instanceId } },
        { reportFailure: false },
      ),
    );

  const cancel = () => {
    const flowId = auth?.flowId;
    if (!flowId) return Promise.resolve(null);
    return act(() =>
      runAtomCommand(
        registry,
        serverEnvironment.cancelProviderAuth,
        { environmentId, input: { instanceId, flowId } },
        { reportFailure: false },
      ),
    );
  };

  const refresh = () =>
    act(() =>
      runAtomCommand(
        registry,
        serverEnvironment.refreshProviders,
        { environmentId, input: { instanceId, fresh: true } },
        { reportFailure: false },
      ),
    );

  const interaction = auth?.interaction ?? null;
  const active = auth !== null && ACTIVE_PHASES.has(auth.phase);
  const flowId = auth?.flowId ?? null;
  const pageUrl = signInPageUrl(auth);

  const respond = (response: ProviderAuthResponse) =>
    interaction === null || flowId === null
      ? Promise.resolve("No active sign-in flow.")
      : act(() =>
          runAtomCommand(
            registry,
            serverEnvironment.respondProviderAuth,
            {
              environmentId,
              input: { instanceId, flowId, interactionId: interaction.id, response },
            },
            { reportFailure: false, reportDefect: false },
          ),
        );

  const openPage = async (url: string, needsConsent: boolean) => {
    if (needsConsent) {
      const problem = await respond({ type: "browser", action: "accept" });
      if (problem !== null) return;
    }
    await Linking.openURL(url);
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaProvider>
        <SafeAreaView style={styles.sheet}>
          <View style={[styles.header, styles.sheetTop]}>
            <AppText style={styles.headerText} numberOfLines={1}>
              Sign in to {instance.name}
            </AppText>
            <Pressable accessibilityRole="button" onPress={onClose}>
              <AppText style={styles.link}>Done</AppText>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={sheetStyles.body} keyboardShouldPersistTaps="handled">
            {!instance.canSignIn ? (
              <AppText style={styles.muted}>
                {instance.message ??
                  `T3 cannot sign ${instance.name} in. Sign in on the machine that runs T3, then refresh.`}
              </AppText>
            ) : (
              <>
                <AppText style={styles.muted}>
                  {auth?.message ?? (auth === null ? "Ready to sign in." : `Status: ${auth.phase}`)}
                </AppText>
                {pageUrl !== null && (
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    style={[styles.button, busy && styles.disabled]}
                    onPress={() => void openPage(pageUrl, false)}
                  >
                    <AppText style={styles.buttonText}>Open sign-in page</AppText>
                  </Pressable>
                )}
                {interaction?.type === "browser" && (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      style={[styles.button, busy && styles.disabled]}
                      onPress={() => void openPage(interaction.url, interaction.requiresConsent)}
                    >
                      <AppText style={styles.buttonText}>Open sign-in page</AppText>
                    </Pressable>
                    {interaction.acceptsCallback === true && flowId !== null && (
                      <SecretInput
                        label="Callback address"
                        placeholder="Paste the address you were sent back to"
                        submitLabel="Finish"
                        disabled={busy}
                        onSubmit={(callbackUrl) =>
                          act(() =>
                            runAtomCommand(
                              registry,
                              serverEnvironment.completeProviderAuth,
                              { environmentId, input: { instanceId, flowId, callbackUrl } },
                              { reportFailure: false, reportDefect: false },
                            ),
                          )
                        }
                      />
                    )}
                  </>
                )}
                {interaction?.type === "deviceCode" && (
                  <View style={sheetStyles.block}>
                    <AppText style={styles.small}>Enter this code in your browser:</AppText>
                    <AppText selectable style={sheetStyles.code}>
                      {interaction.userCode}
                    </AppText>
                    <Pressable
                      accessibilityRole="button"
                      style={[styles.quietButton, sheetStyles.compact]}
                      onPress={() => void Linking.openURL(interaction.url)}
                    >
                      <AppText style={styles.small}>Open verification page</AppText>
                    </Pressable>
                  </View>
                )}
                {interaction?.type === "terminal" && (
                  <SecretInput
                    label="Terminal response"
                    placeholder="Paste code or response"
                    submitLabel="Submit"
                    disabled={busy}
                    onSubmit={(data) => respond({ type: "terminal", data })}
                  />
                )}
              </>
            )}

            <View style={sheetStyles.actions}>
              {instance.canSignIn && !active && (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  style={[styles.button, sheetStyles.compact, busy && styles.disabled]}
                  onPress={() => void start()}
                >
                  <AppText style={[styles.small, styles.buttonText]}>Start sign-in</AppText>
                </Pressable>
              )}
              {active && (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  style={[styles.quietButton, sheetStyles.compact, busy && styles.disabled]}
                  onPress={() => void cancel()}
                >
                  <AppText style={styles.small}>Cancel</AppText>
                </Pressable>
              )}
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                style={[styles.quietButton, sheetStyles.compact, busy && styles.disabled]}
                onPress={() => void refresh()}
              >
                <AppText style={styles.small}>Refresh</AppText>
              </Pressable>
            </View>

            {error !== null && (
              <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
                {error}
              </AppText>
            )}
          </ScrollView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

const sheetStyles = StyleSheet.create({
  body: { gap: 16, padding: 16, paddingBottom: 32 },
  block: { gap: 6 },
  code: { fontFamily: "monospace", fontSize: 18, fontWeight: "700" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  compact: { paddingHorizontal: 12, paddingVertical: 8 },
});
