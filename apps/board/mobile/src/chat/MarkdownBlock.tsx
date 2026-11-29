import type { ListItem, PhrasingContent, RootContent } from "mdast";
import { Fragment, memo, type ReactNode } from "react";
import { Linking, View } from "react-native";

import { AppText } from "../AppText";
import { styles } from "../styles";
import { isWebLink, keyOf, parseMarkdown, sourceOf } from "./chat";

/** One block of a reply. It parses again only when its own text changes. */
export const MarkdownBlock = memo(function MarkdownBlock({ text }: { text: string }) {
  return blocks(parseMarkdown(text).children, text);
});

const blocks = (nodes: ReadonlyArray<RootContent>, text: string) =>
  nodes.map((node) => <Fragment key={keyOf(node)}>{block(node, text)}</Fragment>);

function block(node: RootContent, text: string): ReactNode {
  switch (node.type) {
    case "paragraph":
      return <AppText selectable>{inline(node.children, text)}</AppText>;
    case "heading":
      return (
        <AppText selectable style={styles.bold}>
          {inline(node.children, text)}
        </AppText>
      );
    case "list":
      return (
        <View style={styles.markdown}>
          {node.children.map((item, index) => (
            <Fragment key={keyOf(item)}>
              {listRow(item, node.ordered ? `${(node.start ?? 1) + index}.` : "•", text)}
            </Fragment>
          ))}
        </View>
      );
    case "code":
      return (
        <View style={styles.codeBlock}>
          {node.lang && <AppText style={styles.codeLanguage}>{node.lang}</AppText>}
          <AppText selectable style={styles.codeText}>
            {node.value}
          </AppText>
        </View>
      );
    case "blockquote":
      return <View style={[styles.markdown, styles.quote]}>{blocks(node.children, text)}</View>;
    case "thematicBreak":
      return <View style={styles.rule} />;
    default:
      return <AppText selectable>{sourceOf(node, text)}</AppText>;
  }
}

function listRow(item: ListItem, marker: string, text: string) {
  const box = item.checked === true ? "☑" : item.checked === false ? "☐" : null;
  return (
    <View style={styles.listRow}>
      <AppText style={styles.muted}>{box ?? marker}</AppText>
      <View style={[styles.markdown, styles.fill]}>{blocks(item.children, text)}</View>
    </View>
  );
}

function inline(nodes: ReadonlyArray<PhrasingContent>, text: string): ReactNode {
  return nodes.map((node) => {
    switch (node.type) {
      case "text":
        return node.value;
      case "break":
        return "\n";
      case "inlineCode":
        return (
          <AppText key={keyOf(node)} style={styles.inlineCode}>
            {node.value}
          </AppText>
        );
      case "strong":
      case "emphasis":
      case "delete":
        return (
          <AppText key={keyOf(node)} style={styles[node.type]}>
            {inline(node.children, text)}
          </AppText>
        );
      case "link":
        return (
          <AppText
            key={keyOf(node)}
            style={styles.markdownLink}
            onPress={isWebLink(node.url) ? () => void Linking.openURL(node.url) : undefined}
          >
            {inline(node.children, text)}
          </AppText>
        );
      default:
        return sourceOf(node, text);
    }
  });
}
