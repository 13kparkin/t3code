import type { TimelineRow } from "@agent-board/app/chat/timeline";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useMemo } from "react";
import { View } from "react-native";

import { AppText } from "../AppText";
import { styles } from "../styles";
import { ChatBrief } from "./ChatBrief";
import { ChatMarkdown } from "./ChatMarkdown";
import { MediaHostContext } from "./MarkdownImage";

export function ChatRow({
  row,
  brief,
  environmentId,
  threadId,
}: {
  row: TimelineRow;
  brief: boolean;
  environmentId: EnvironmentId;
  threadId: ThreadId;
}) {
  const media = useMemo(() => ({ environmentId, threadId }), [environmentId, threadId]);
  switch (row.kind) {
    case "user":
      return brief ? (
        <ChatBrief text={row.text} />
      ) : (
        <View style={styles.bubble}>
          <ChatMarkdown text={row.text} trust="trusted" />
        </View>
      );
    case "assistant":
      return (
        <MediaHostContext value={media}>
          <ChatMarkdown text={row.text} streaming={row.streaming} trust="trusted" />
        </MediaHostContext>
      );
    case "work": {
      const running = row.steps.find((step) => step.running);
      const failed = row.steps.filter((step) => step.failed).length;
      const count = row.steps.length;
      return (
        <AppText style={[styles.small, styles.faint]} numberOfLines={1}>
          {running === undefined
            ? `${count} ${count === 1 ? "tool call" : "tool calls"}`
            : `… ${running.label}`}
          {failed > 0 && <AppText style={styles.error}> · {failed} failed</AppText>}
        </AppText>
      );
    }
    case "notice":
      return <AppText style={row.error ? styles.error : styles.muted}>{row.text}</AppText>;
  }
}
