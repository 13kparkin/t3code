import { splitMarkdownBlocks } from "@agent-board/app/chat/markdownBlocks";
import { View } from "react-native";

import { styles } from "../styles";
import type { MarkdownTrust } from "./imageSource";
import { MarkdownBlock } from "./MarkdownBlock";

/** A reply as the desktop draws it. While it streams, only its last block parses again. */
export function ChatMarkdown({
  text,
  streaming,
  trust = "other",
}: {
  text: string;
  streaming?: boolean;
  trust?: MarkdownTrust;
}) {
  const blocks = (streaming ? splitMarkdownBlocks(text) : null) ?? [text];
  return (
    <View style={styles.markdown}>
      {blocks.map((source, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- streamed blocks only change at the end
        <MarkdownBlock key={index} text={source} trust={trust} />
      ))}
    </View>
  );
}
