import { isWebLink } from "@agent-board/app/browser/tabs";
import type { ListItem, PhrasingContent, RootContent, Table } from "mdast";
import { Fragment, memo, type ReactNode } from "react";
import { Linking, ScrollView, View } from "react-native";

import { AppText } from "../AppText";
import { styles } from "../styles";
import { asWritten, keyOf, parseMarkdown, sourceOf, tableColumnWidths } from "./chat";

/** One block of a reply. It parses again only when its own text changes. */
export const MarkdownBlock = memo(function MarkdownBlock({ text }: { text: string }) {
  const root = parseMarkdown(text);
  return root === null ? (
    <AppText selectable>{asWritten(text)}</AppText>
  ) : (
    blocks(root.children, text, 0)
  );
});

// Agent text can nest quotes and lists without limit; past this, a nested block shows as written.
const MAX_DEPTH = 16;

const blocks = (nodes: ReadonlyArray<RootContent>, text: string, depth: number) =>
  nodes.map((node) => <Fragment key={keyOf(node)}>{block(node, text, depth)}</Fragment>);

function block(node: RootContent, text: string, depth: number): ReactNode {
  if (depth > MAX_DEPTH) return <AppText selectable>{sourceOf(node, text)}</AppText>;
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
              {listRow(item, node.ordered ? `${(node.start ?? 1) + index}.` : "•", text, depth)}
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
      return (
        <View style={[styles.markdown, styles.quote]}>
          {blocks(node.children, text, depth + 1)}
        </View>
      );
    case "table":
      return table(node, text);
    case "thematicBreak":
      return <View style={styles.rule} />;
    default:
      return <AppText selectable>{sourceOf(node, text)}</AppText>;
  }
}

function table(node: Table, text: string) {
  const widths = tableColumnWidths(node);
  return (
    <ScrollView horizontal>
      <View style={styles.table}>
        {node.children.map((row, rowIndex) => (
          <View key={keyOf(row)} style={styles.tableRow}>
            {row.children.map((cell, column) => (
              <AppText
                key={keyOf(cell)}
                selectable
                style={[
                  styles.tableCell,
                  rowIndex === 0 && styles.bold,
                  { textAlign: node.align?.[column] ?? "left", width: widths[column] },
                ]}
              >
                {inline(cell.children, text)}
              </AppText>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function listRow(item: ListItem, marker: string, text: string, depth: number) {
  const glyph = item.checked == null ? marker : item.checked ? "☑" : "☐";
  return (
    <View style={styles.listRow}>
      <AppText style={styles.muted}>{glyph}</AppText>
      <View style={[styles.markdown, styles.fill]}>{blocks(item.children, text, depth + 1)}</View>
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
