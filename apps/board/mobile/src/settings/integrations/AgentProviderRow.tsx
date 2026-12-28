import { toPickable } from "@agent-board/app/providers/providers";
import {
  agentStatus,
  instanceMutation,
  readsUsage,
  savedConfig,
  usageAccessAllowed,
  usageLine,
} from "@agent-board/app/settings/integrations/agentProviders";
import { providerFields, withField } from "@agent-board/app/settings/integrations/providerFields";
import type { SettingsInput } from "@agent-board/app/settings/settingsModel";
import { COLORS, PALETTE } from "@agent-board/app/theme/tokens";
import { showsUsage } from "@agent-board/app/usage/usage";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { usageAccessReadsLabel } from "@t3tools/client-runtime/state/usage-access";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import { useState } from "react";

const isFlag = Schema.is(Schema.Boolean);
const isText = Schema.is(Schema.String);
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import { styles } from "../../styles";
import { CommitTextInput } from "../ui/CommitTextInput";
import { Row } from "../ui/Row";
import { SelectSheet } from "../ui/SelectSheet";
import { SettingSwitch } from "../ui/SettingSwitch";
import { SignInSheet } from "./SignInSheet";

export function AgentProviderRow({
  environmentId,
  provider,
  settings,
  now,
  first = false,
  onSave,
}: {
  environmentId: EnvironmentId;
  provider: ServerProvider;
  settings: ServerSettings;
  now: number;
  first?: boolean;
  onSave: (input: SettingsInput) => void;
}) {
  const [modelsOpen, setModelsOpen] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const instance = toPickable(provider);
  const status = agentStatus(provider);
  const why = provider.unavailableReason ?? provider.message ?? null;
  const definition = providerClients.get(provider.driver);
  const config = savedConfig(settings, provider);
  const fields =
    definition !== undefined && config !== null ? providerFields(definition, config) : [];
  const facts = [
    provider.version === null ? null : `Version ${provider.version}.`,
    instance.account === null ? null : `Signed in as ${instance.account}.`,
    `${instance.models.length} ${instance.models.length === 1 ? "model" : "models"}.`,
    showsUsage(provider) ? `Usage: ${usageLine(provider, now)}` : null,
  ].filter((fact) => fact !== null);

  return (
    <Row
      title={instance.name}
      description={facts.join(" ")}
      first={first}
      control={
        <View style={rowStyles.controls}>
          <AppText
            style={[
              styles.tag,
              status.tone === "connected"
                ? rowStyles.connected
                : status.tone === "attention"
                  ? rowStyles.attention
                  : styles.muted,
            ]}
          >
            {status.label}
          </AppText>
          <SettingSwitch
            label={`${instance.name} on`}
            value={provider.enabled}
            onChange={(enabled) =>
              onSave({
                patch: {},
                providerInstanceMutation: instanceMutation(settings, provider, { enabled }),
              })
            }
          />
        </View>
      }
    >
      {provider.enabled && (
        <View style={rowStyles.details}>
          {why !== null && status.tone !== "connected" && (
            <AppText style={[styles.small, styles.muted]}>{why}</AppText>
          )}
          {instance.signIn === "signed-out" && (
            <>
              <Pressable
                accessibilityRole="button"
                style={[styles.quietButton, rowStyles.compact]}
                onPress={() => setSignInOpen(true)}
              >
                <AppText style={styles.small}>Sign in</AppText>
              </Pressable>
              <SignInSheet
                environmentId={environmentId}
                instance={instance}
                visible={signInOpen}
                onClose={() => setSignInOpen(false)}
              />
            </>
          )}
          {readsUsage(provider) && (
            <View style={rowStyles.inlineRow}>
              <View style={styles.fill}>
                <AppText style={rowStyles.subLabel}>Usage access</AppText>
                <AppText style={[styles.small, styles.faint]}>
                  {usageAccessReadsLabel(provider.driver)}
                </AppText>
              </View>
              <SettingSwitch
                label={`Usage access for ${instance.name}`}
                value={usageAccessAllowed(settings, provider)}
                onChange={(allowed) =>
                  onSave({
                    patch: {},
                    providerInstanceMutation: instanceMutation(settings, provider, {
                      usageAccess: allowed ? "allowed" : "denied",
                    }),
                  })
                }
              />
            </View>
          )}
          {config !== null &&
            fields.map((field) => {
              if (field.secret) {
                return (
                  <View key={field.key} style={rowStyles.field}>
                    <AppText style={rowStyles.subLabel}>{field.label}</AppText>
                    <AppText style={[styles.small, styles.faint]}>
                      Kept secret by the engine.
                    </AppText>
                  </View>
                );
              }
              const raw = config[field.key];
              if (field.control === "switch") {
                const checked = isFlag(raw) ? raw : (field.defaultBoolean ?? false);
                return (
                  <View key={field.key} style={rowStyles.inlineRow}>
                    <View style={styles.fill}>
                      <AppText style={rowStyles.subLabel}>{field.label}</AppText>
                      {field.description !== null && (
                        <AppText style={[styles.small, styles.faint]}>{field.description}</AppText>
                      )}
                    </View>
                    <SettingSwitch
                      label={field.label}
                      value={checked}
                      onChange={(next) => {
                        const updated = withField(config, field, next);
                        onSave({
                          patch: {},
                          providerInstanceMutation: instanceMutation(settings, provider, {
                            config: updated,
                          }),
                        });
                      }}
                    />
                  </View>
                );
              }
              if (field.control === "select") {
                const current = isText(raw) ? raw : "";
                return (
                  <View key={field.key} style={rowStyles.field}>
                    <AppText style={rowStyles.subLabel}>{field.label}</AppText>
                    <SelectSheet
                      label={field.label}
                      value={current}
                      options={field.options.map((opt) => ({ value: opt.value, title: opt.label }))}
                      onChange={(next) => {
                        if (!field.accepts(next)) return;
                        onSave({
                          patch: {},
                          providerInstanceMutation: instanceMutation(settings, provider, {
                            config: withField(config, field, next),
                          }),
                        });
                      }}
                    />
                  </View>
                );
              }
              return (
                <View key={field.key} style={rowStyles.field}>
                  <AppText style={rowStyles.subLabel}>{field.label}</AppText>
                  <CommitTextInput
                    label={field.label}
                    value={isText(raw) ? raw : ""}
                    placeholder={field.placeholder ?? undefined}
                    onCommit={(next) => {
                      const trimmed = next.trim();
                      if (trimmed !== "" && !field.accepts(trimmed)) return;
                      onSave({
                        patch: {},
                        providerInstanceMutation: instanceMutation(settings, provider, {
                          config: withField(config, field, trimmed),
                        }),
                      });
                    }}
                  />
                </View>
              );
            })}
          {instance.models.length > 0 && (
            <View style={rowStyles.field}>
              <Pressable accessibilityRole="button" onPress={() => setModelsOpen((open) => !open)}>
                <AppText style={[styles.small, styles.muted]}>
                  {modelsOpen ? "Hide models" : `Show ${instance.models.length} models`}
                </AppText>
              </Pressable>
              {modelsOpen && (
                <View style={rowStyles.models}>
                  {instance.models.map((model) => (
                    <AppText key={model.slug} style={styles.small} numberOfLines={1}>
                      {model.name}
                      {model.legacy ? " · Legacy" : ""}
                    </AppText>
                  ))}
                </View>
              )}
            </View>
          )}
        </View>
      )}
    </Row>
  );
}

const rowStyles = StyleSheet.create({
  controls: { alignItems: "center", flexDirection: "row", gap: 8 },
  connected: { color: PALETTE["emerald-400"] },
  attention: { color: PALETTE["amber-300"] },
  details: { gap: 10, paddingTop: 4 },
  compact: { alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 6 },
  inlineRow: { alignItems: "center", flexDirection: "row", gap: 12 },
  subLabel: { color: COLORS.fg, fontSize: 13 },
  field: { gap: 4 },
  models: { gap: 2, paddingLeft: 4 },
});
