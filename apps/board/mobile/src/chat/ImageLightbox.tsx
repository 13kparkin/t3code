import { COLORS } from "@agent-board/app/theme/tokens";
import { useState } from "react";
import { Image, Modal, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../AppText";
import { IconClose } from "../icons";
import { styles } from "../styles";

/** Full-screen modal viewer for enlarging a chat image on phones and foldables. */
export function ImageLightbox({
  uri,
  alt,
  visible,
  onClose,
}: {
  uri: string;
  alt?: string | null;
  visible: boolean;
  onClose: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const [failed, setFailed] = useState(false);
  const label = alt && alt.length > 0 ? alt : "Image preview";
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={lightboxStyles.backdrop}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss image"
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
        <View style={lightboxStyles.imageWrap} pointerEvents="box-none">
          {failed ? (
            <AppText style={styles.muted}>{alt || "Image unavailable"}</AppText>
          ) : (
            <Pressable
              accessibilityLabel={label}
              onPress={onClose}
              style={{ width: width * 0.94, height: height * 0.82 }}
            >
              <Image
                source={{ uri }}
                accessibilityLabel={label}
                resizeMode="contain"
                style={lightboxStyles.fullImage}
                onError={() => setFailed(true)}
              />
            </Pressable>
          )}
        </View>
        <SafeAreaView
          edges={["top", "right"]}
          style={lightboxStyles.closeArea}
          pointerEvents="box-none"
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close image"
            hitSlop={8}
            onPress={onClose}
            style={lightboxStyles.closeButton}
          >
            <IconClose size={20} color="#ffffff" strokeWidth={2} />
          </Pressable>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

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
        style={lightboxStyles.thumbnailFrame}
      >
        <Image
          source={{ uri }}
          accessibilityLabel={alt || "Image"}
          resizeMode="contain"
          style={lightboxStyles.thumbnail}
          onError={() => setFailed(true)}
        />
      </Pressable>
      {open && <ImageLightbox uri={uri} alt={alt} visible={open} onClose={() => setOpen(false)} />}
    </>
  );
}

const lightboxStyles = StyleSheet.create({
  backdrop: {
    alignItems: "center",
    backgroundColor: "rgba(0, 0, 0, 0.9)",
    flex: 1,
    justifyContent: "center",
  },
  imageWrap: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
  },
  fullImage: {
    height: "100%",
    width: "100%",
  },
  closeArea: {
    position: "absolute",
    right: 12,
    top: 12,
  },
  closeButton: {
    alignItems: "center",
    backgroundColor: "rgba(0, 0, 0, 0.65)",
    borderColor: "rgba(255, 255, 255, 0.25)",
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    height: 48,
    justifyContent: "center",
    width: 48,
  },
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
