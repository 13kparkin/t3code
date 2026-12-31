import { type ReactNode, useRef, useState } from "react";
import { KeyboardAvoidingView, View, type ViewInstance } from "react-native";

import { styles } from "../styles";

/** A thread's messages and the controls below them, kept above the keyboard. */
export function KeyboardFrame({ children }: { children: ReactNode }) {
  // The keyboard's position is in window coordinates, and this frame starts below the window's top.
  const frame = useRef<ViewInstance>(null);
  const [top, setTop] = useState(0);
  return (
    <View
      ref={frame}
      style={styles.fill}
      onLayout={() => frame.current?.measureInWindow((_x, y) => setTop(y))}
    >
      <KeyboardAvoidingView
        behavior="padding"
        keyboardVerticalOffset={top}
        style={[styles.fill, styles.readable]}
      >
        {children}
      </KeyboardAvoidingView>
    </View>
  );
}
