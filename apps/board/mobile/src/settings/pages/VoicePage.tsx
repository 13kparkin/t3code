import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext } from "react";
import { Pressable, StyleSheet } from "react-native";

import { AppText } from "../../AppText";
import { styles } from "../../styles";
import type { EnginePageProps } from "../pageProps";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { speech } from "../voice";

export function VoicePage({ environmentId }: EnginePageProps) {
  const registry = useContext(RegistryContext);
  const error = useAtomValue(speech.speechCheckAtom(environmentId));
  const status = useAtomValue(speech.speechStatusAtom);
  const install = useAtomValue(speech.speechInstallAtom);

  return (
    <Section
      title="Call transcription"
      note="The board transcribes calls with this model on your engine. The audio goes nowhere else."
    >
      {error !== null ? (
        <Row title="Speech status unavailable" first>
          <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
            {error}
          </AppText>
        </Row>
      ) : status === null ? (
        <Row title="Reading the engine's speech status." first />
      ) : !status.supported ? (
        <Row title="Not supported" description={status.reason} first />
      ) : (
        <Row
          title={status.model}
          description={`${speech.modelInstalled(status) ? "Installed" : "Not installed"} · ${Math.round(status.size / 1024 / 1024)} MB`}
          first
          control={
            speech.modelInstalled(status) ? undefined : (
              <Pressable
                accessibilityRole="button"
                disabled={install.status === "installing"}
                style={[
                  styles.button,
                  pageStyles.compactButton,
                  install.status === "installing" && styles.disabled,
                ]}
                onPress={() =>
                  void speech.installSpeechModel(registry, environmentId, status.modelId)
                }
              >
                <AppText style={[styles.small, styles.buttonText]}>
                  {install.status === "installing" ? "Installing…" : "Install"}
                </AppText>
              </Pressable>
            )
          }
        >
          {install.status === "failed" && (
            <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
              {install.message}
            </AppText>
          )}
        </Row>
      )}
    </Section>
  );
}

const pageStyles = StyleSheet.create({
  compactButton: { paddingHorizontal: 12, paddingVertical: 6 },
});
