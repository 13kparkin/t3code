import { GROUP_TITLE, type SlashItem } from "@agent-board/app/chat/slash";
import { Fragment } from "react";
import { Pressable, ScrollView } from "react-native";

import { AppText } from "../AppText";
import { styles } from "../styles";

/** The `/`, `$`, `@` and `#` menu above the composer, the desktop's slash menu with taps for keys. */
export function TriggerMenu({
  items,
  empty,
  onPick,
}: {
  items: ReadonlyArray<SlashItem>;
  empty: string;
  onPick: (item: SlashItem) => void;
}) {
  return (
    <ScrollView
      style={styles.menu}
      keyboardShouldPersistTaps="always"
      accessibilityLabel="Commands and skills"
    >
      {items.length === 0 ? (
        <AppText style={[styles.menuRow, styles.muted]}>{empty}</AppText>
      ) : (
        items.map((item, index) => (
          <Fragment key={item.id}>
            {item.group !== items[index - 1]?.group && (
              <AppText style={styles.menuGroup}>{GROUP_TITLE[item.group]}</AppText>
            )}
            <Pressable
              accessibilityRole="button"
              onPress={() => onPick(item)}
              style={styles.menuRow}
            >
              <AppText numberOfLines={2}>
                <AppText style={styles.bold}>{item.label}</AppText>
                {item.hint !== null && <AppText style={styles.faint}> {item.hint}</AppText>}
                {item.description !== "" && (
                  <AppText style={styles.muted}> {item.description}</AppText>
                )}
              </AppText>
            </Pressable>
          </Fragment>
        ))
      )}
    </ScrollView>
  );
}
