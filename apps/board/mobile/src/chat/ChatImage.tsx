import { COLORS } from "@agent-board/app/theme/tokens";
import { useState } from "react";
import { Image, Pressable, StyleSheet } from "react-native";

import { AppText } from "../AppText";
import { styles } from "../styles";
import { ImageLightbox } from "./ImageLightbox";

/** Inline chat image thumbnail that opens `ImageLightbox` when tapped. */
export function ChatImage({ uri, alt }: { uri: string; alt?: string | null }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <AppText selectable style={styles.muted}>
        {alt || "Image"}
      </AppText>
    );
  }
  const label = alt && alt.length > 0 ? `Enlarge ${alt}` : "Enlarge image";
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => setOpen(true)}
        style={imageStyles.thumbnailFrame}
      >
        <Image
          source={{ uri }}
          accessibilityLabel={alt || "Image"}
          resizeMode="contain"
          style={imageStyles.thumbnail}
          onError={() => setFailed(true)}
        />
      </Pressable>
      {open && <ImageLightbox uri={uri} alt={alt} visible={open} onClose={() => setOpen(false)} />}
    </>
  );
}

const imageStyles = StyleSheet.create({
  thumbnailFrame: {
    backgroundColor: COLORS.panel,
    borderColor: COLORS.line,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    marginVertical: 4,
    overflow: "hidden",
    width: "100%",
  },
  thumbnail: {
    height: 220,
    width: "100%",
  },
});
