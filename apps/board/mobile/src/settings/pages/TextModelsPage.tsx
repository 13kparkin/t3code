import {
  modelSelectionOf,
  pickOf,
  selectionWarning,
  textInstances,
} from "@agent-board/app/providers/providers";
import { useAtomValue } from "@effect/atom-react";
import { useMemo } from "react";
import { Pressable, StyleSheet } from "react-native";

import { AppText } from "../../AppText";
import { engineProvidersAtom } from "../../connection/engine";
import { styles } from "../../styles";
import type { EnginePageProps } from "../pageProps";
import { ModelPickerSheet } from "../ui/ModelPickerSheet";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";

const TASKS = [
  {
    key: "textGenerationModelSelection",
    title: "Thread titles and other generated text",
    description: "Also names branches and writes commit messages until they get their own model.",
  },
  {
    key: "sourceControlWriterModelSelection",
    title: "Commit messages, pull requests, and branch names",
    description: "Leave it unset to follow the model above.",
  },
] as const;

export function TextModelsPage({ settings, save }: EnginePageProps) {
  const providers = useAtomValue(engineProvidersAtom);
  const instances = useMemo(() => textInstances(providers), [providers]);

  return (
    <Section
      title="Text generation models"
      note="Branch names come from the commit and branch model, or from the first when that is unset. Pick an instance that is installed and signed in."
    >
      {TASKS.map((task, index) => {
        const own = settings[task.key];
        const selection = own ?? settings.textGenerationModelSelection;
        const warning = selectionWarning(providers, selection);
        return (
          <Row key={task.key} title={task.title} description={task.description} first={index === 0}>
            <ModelPickerSheet
              label={task.title}
              instances={instances}
              value={pickOf(instances, selection)}
              onChange={(next) => {
                const picked = modelSelectionOf(instances, next);
                if (picked !== null) save({ patch: { [task.key]: picked } });
              }}
            />
            {task.key === "sourceControlWriterModelSelection" && own !== null && (
              <Pressable
                accessibilityRole="button"
                style={[styles.quietButton, pageStyles.compactButton]}
                onPress={() => save({ patch: { [task.key]: null } })}
              >
                <AppText style={styles.small}>Follow text generation</AppText>
              </Pressable>
            )}
            {warning !== null && (
              <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
                {warning}
              </AppText>
            )}
          </Row>
        );
      })}
    </Section>
  );
}

const pageStyles = StyleSheet.create({
  compactButton: { alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 6 },
});
