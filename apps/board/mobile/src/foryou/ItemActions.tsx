import type { ForYouAnswer, ForYouItem } from "@agent-board/app/domain/forYou";
import { COLORS } from "@agent-board/app/theme/tokens";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppTextInput } from "../AppTextInput";
import { IconSend } from "../icons";
import { styles } from "../styles";
import { ChoiceButton } from "./ChoiceButton";

export function ItemActions({
  item,
  sent,
  send,
}: {
  item: ForYouItem;
  sent: boolean;
  send: (answer: ForYouAnswer) => void;
}) {
  const [typed, setTyped] = useState("");
  if (item.kind === "question") {
    const text = typed.trim();
    const disabled = sent || text === "";
    return (
      <>
        <View style={styles.options}>
          {(item.options ?? []).map((option) => (
            <ChoiceButton
              key={option}
              disabled={sent}
              onPress={() => send({ type: "text", text: option })}
            >
              {option}
            </ChoiceButton>
          ))}
        </View>
        <View style={styles.composerRow}>
          <AppTextInput
            multiline
            editable={!sent}
            value={typed}
            onChangeText={setTyped}
            placeholder="Type your own answer"
            accessibilityLabel="Your answer"
            style={styles.composerInput}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send answer"
            accessibilityState={{ disabled }}
            disabled={disabled}
            hitSlop={8}
            onPress={() => send({ type: "text", text })}
            style={[styles.roundButton, disabled && styles.disabled]}
          >
            <IconSend size={14} color={COLORS.bg} />
          </Pressable>
        </View>
      </>
    );
  }
  if (item.kind === "read") {
    return (
      <ChoiceButton
        primary
        disabled={sent}
        onPress={() => send({ type: "choice", choice: "read" })}
      >
        Mark read
      </ChoiceButton>
    );
  }
  const yes = item.kind === "resume" ? "resume" : "approve";
  return (
    <>
      <ChoiceButton primary disabled={sent} onPress={() => send({ type: "choice", choice: yes })}>
        {yes === "resume" ? "Resume" : "Approve"}
      </ChoiceButton>
      {item.status !== "held" && (
        <ChoiceButton disabled={sent} onPress={() => send({ type: "choice", choice: "hold" })}>
          Hold
        </ChoiceButton>
      )}
    </>
  );
}
