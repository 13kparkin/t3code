import {
  chooseOption,
  createPendingQuestions,
  dismissQuestion,
  draftAnswers,
  EMPTY_FORM,
  questionFormsAtom,
  questionKey,
  readyAnswers,
  stopQuestionThread,
  submitQuestion,
  typeAnswer,
} from "@agent-board/app/chat/pendingQuestion";
import { COLORS, PALETTE } from "@agent-board/app/theme/tokens";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { isPendingUserInputOptionSelected } from "@t3tools/client-runtime/state/pending-user-input";
import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { memo, useContext, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "../AppText";
import { AppTextInput } from "../AppTextInput";
import { connectedEnvironmentAtom } from "../board/files";
import { ChoiceButton } from "../foryou/ChoiceButton";
import { questionCommands } from "../state/threads";
import { styles } from "../styles";

export function PendingQuestions({
  environmentId,
  threadId,
  projection,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  projection: OrchestrationV2ThreadProjection | null;
}) {
  const [pendingOf] = useState(createPendingQuestions);
  const pending = pendingOf(projection);
  const [request] = pending;
  if (request === undefined) return null;
  return (
    <QuestionCard
      key={request.requestId}
      environmentId={environmentId}
      threadId={threadId}
      request={request}
      queued={pending.length}
    />
  );
}

const QuestionCard = memo(function QuestionCard({
  environmentId,
  threadId,
  request,
  queued,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  request: ThreadPendingUserInput;
  queued: number;
}) {
  const registry = useContext(RegistryContext);
  const at = { registry, environmentId, threadId };
  const key = questionKey(at, request);
  const form = useAtomValue(questionFormsAtom, (forms) => forms[key] ?? EMPTY_FORM);
  // A command sent over a dropped socket waits for it with no sign, as the composer's would.
  const connected = useAtomValue(connectedEnvironmentAtom) === environmentId;
  const answers = draftAnswers(request, form);
  const resumable = request.responseCapability !== "not_resumable";
  const locked = form.sending || !resumable;
  const blocked = form.sending || !connected;

  return (
    <View accessibilityLabel="Question from the agent" style={local.questionCard}>
      {queued > 1 && <AppText style={[styles.small, styles.muted]}>1 of {queued}</AppText>}
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={local.questionBody}>
        {request.questions.map((question) => {
          const draft = answers[question.id];
          return (
            <View key={question.id} style={local.questionBody}>
              <AppText style={[styles.small, styles.warn]}>{question.header}</AppText>
              <AppText>{question.question}</AppText>
              {question.options.map((option) => {
                const value = option.value ?? option.label;
                const selected = isPendingUserInputOptionSelected(question, draft, value);
                return (
                  <Pressable
                    key={value}
                    accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                    accessibilityState={{ checked: selected, disabled: locked }}
                    disabled={locked}
                    onPress={() => chooseOption(at, request, question, value)}
                    style={[local.questionOption, selected && local.questionOptionOn]}
                  >
                    <AppText style={selected ? styles.bold : undefined}>{option.label}</AppText>
                    {option.description !== option.label && (
                      <AppText style={[styles.small, styles.muted]}>{option.description}</AppText>
                    )}
                  </Pressable>
                );
              })}
              {question.allowCustomAnswer !== false && (
                <AppTextInput
                  value={draft?.customAnswer ?? ""}
                  onChangeText={(text) => typeAnswer(at, request, question, text)}
                  editable={!locked}
                  multiline
                  placeholder={question.options.length === 0 ? "Your answer" : "Other"}
                  accessibilityLabel={`${question.header}: your own answer`}
                />
              )}
            </View>
          );
        })}
      </ScrollView>
      {!resumable && (
        <AppText style={styles.warn}>
          This question can no longer be answered because its session is gone. Stop the turn to
          clear it.
        </AppText>
      )}
      {!connected && <AppText style={styles.muted}>Not connected to the engine.</AppText>}
      {form.error !== null && (
        <AppText accessibilityRole="alert" style={styles.error}>
          {form.error}
        </AppText>
      )}
      <View style={styles.cardRow}>
        <View style={styles.fill} />
        {request.dismissible && (
          <ChoiceButton
            disabled={blocked}
            onPress={() => void dismissQuestion(questionCommands, at, request)}
          >
            Dismiss
          </ChoiceButton>
        )}
        {resumable ? (
          <ChoiceButton
            primary
            disabled={blocked || readyAnswers(request, form) === null}
            onPress={() => void submitQuestion(questionCommands, at, request)}
          >
            {form.sending ? "Sending" : "Submit"}
          </ChoiceButton>
        ) : (
          <ChoiceButton
            primary
            disabled={blocked}
            onPress={() => void stopQuestionThread(questionCommands, at, request)}
          >
            Stop
          </ChoiceButton>
        )}
      </View>
    </View>
  );
});

const local = StyleSheet.create({
  questionCard: {
    backgroundColor: COLORS.panel,
    borderColor: PALETTE["amber-300"],
    borderRadius: 12,
    borderWidth: 1,
    gap: 8,
    marginHorizontal: 16,
    maxHeight: "60%",
    padding: 12,
  },
  questionBody: { gap: 6 },
  questionOption: { borderColor: COLORS.line, borderRadius: 8, borderWidth: 1, padding: 8 },
  questionOptionOn: { backgroundColor: COLORS.bg, borderColor: COLORS.fg },
});
