import previewStreamScript from "@agent-board/mobile-preview-stream";
import {
  type PreviewStreamControl,
  previewStreamHostSetupMessage,
  type PreviewStreamViewport,
} from "@t3tools/client-runtime/preview/server-browser-stream";
import { COLORS } from "@agent-board/app/theme/tokens";
import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentId, PreviewStreamHostSetup } from "@t3tools/contracts";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { WebView } from "react-native-webview";

import { AppText } from "../AppText";
import { styles } from "../styles";
import type { AgentTabRef } from "./boardPreviewThreads";
import {
  previewStreamAccessAtom,
  retryPreviewStreamAccess,
  usePreviewStreamAccess,
} from "./previewAtoms";
import { buildPreviewStreamDocument, parsePreviewStreamMessage } from "./previewStreamDocument";

const MAX_REFUSALS = 3;
const BOOTSTRAP_TIMEOUT_MS = 15_000;

export function BrowserStreamView({
  environmentId,
  target,
  active,
  paused,
  onControl,
  onViewport,
  onNextTab,
}: {
  environmentId: EnvironmentId;
  target: AgentTabRef;
  active: boolean;
  paused: boolean;
  onControl?: (control: PreviewStreamControl | null) => void;
  onViewport?: (viewport: PreviewStreamViewport | null) => void;
  onNextTab?: (() => void) | undefined;
}) {
  const registry = useContext(RegistryContext);
  const access = usePreviewStreamAccess(environmentId);
  const webViewRef = useRef<WebView | null>(null);
  const bootstrapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refusalsRef = useRef(0);
  const recoveredRef = useRef(false);
  const [painted, setPainted] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [setup, setSetup] = useState<PreviewStreamHostSetup | null>(null);
  const [remountKey, setRemountKey] = useState(0);

  const clearBootstrapTimer = () => {
    if (bootstrapTimerRef.current !== null) {
      clearTimeout(bootstrapTimerRef.current);
      bootstrapTimerRef.current = null;
    }
  };

  useLayoutEffect(() => {
    if (!active || access === null) return;
    const view = webViewRef.current;
    bootstrapTimerRef.current = setTimeout(() => {
      setProblem("Browser viewer took too long to start. Reconnect to try again.");
    }, BOOTSTRAP_TIMEOUT_MS);
    return () => {
      if (bootstrapTimerRef.current !== null) {
        clearTimeout(bootstrapTimerRef.current);
        bootstrapTimerRef.current = null;
      }
      view?.injectJavaScript("window.BoardPreviewStream?.stop(); true;");
      onControl?.(null);
      onViewport?.(null);
    };
  }, [access, active, onControl, onViewport]);

  useLayoutEffect(() => {
    if (!active || access === null) return;
    webViewRef.current?.injectJavaScript(
      `window.BoardPreviewStream?.setPaused(${paused ? "true" : "false"}); true;`,
    );
  }, [access, active, paused]);

  const retry = () => {
    clearBootstrapTimer();
    refusalsRef.current = 0;
    recoveredRef.current = false;
    setPainted(false);
    setProblem(null);
    setGone(false);
    setSetup(null);
    registry.refresh(previewStreamAccessAtom(environmentId));
    setRemountKey((key) => key + 1);
    bootstrapTimerRef.current = setTimeout(() => {
      setProblem("Browser viewer took too long to start. Reconnect to try again.");
    }, BOOTSTRAP_TIMEOUT_MS);
  };

  const processTerminated = () => {
    clearBootstrapTimer();
    if (!recoveredRef.current) {
      recoveredRef.current = true;
      setPainted(false);
      setRemountKey((key) => key + 1);
      return;
    }
    setProblem("Browser viewer stopped. Reconnect to try again.");
  };

  if (!active) return <View style={styles.browserStreamFrame} />;
  if (access === null) {
    return (
      <View style={styles.browserStreamFrame}>
        <View style={styles.browserOverlay}>
          <AppText style={styles.muted}>Connecting to engine...</AppText>
        </View>
      </View>
    );
  }

  const baseUrl = Platform.OS === "android" ? "https://localhost/" : "file:///";
  const source = {
    html: buildPreviewStreamDocument(
      {
        access,
        threadId: target.threadId,
        tabId: target.tabId,
        background: COLORS.bg,
      },
      previewStreamScript,
      "Browser viewer stopped unexpectedly.",
    ),
    baseUrl,
  };

  return (
    <View style={styles.browserStreamFrame}>
      <WebView<object>
        key={remountKey}
        ref={webViewRef}
        source={source}
        originWhitelist={["*"]}
        scrollEnabled={false}
        bounces={false}
        mixedContentMode="always"
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={Platform.OS === "ios"}
        geolocationEnabled={false}
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        keyboardDisplayRequiresUserAction
        contentInsetAdjustmentBehavior="never"
        style={styles.browserWebView}
        onError={() => {
          clearBootstrapTimer();
          setProblem("Browser viewer could not load. Reconnect to try again.");
        }}
        onHttpError={() => {
          clearBootstrapTimer();
          setProblem("Browser viewer could not load. Reconnect to try again.");
        }}
        onContentProcessDidTerminate={processTerminated}
        onRenderProcessGone={processTerminated}
        onShouldStartLoadWithRequest={(request) =>
          request.url === "about:blank" || request.url === baseUrl
        }
        onMessage={(event) => {
          const message = parsePreviewStreamMessage(event.nativeEvent.data);
          if (message === null) return;
          clearBootstrapTimer();
          switch (message.type) {
            case "status":
              if (message.status === "streaming") {
                refusalsRef.current = 0;
                recoveredRef.current = false;
                setPainted(true);
                setProblem(null);
              } else if (message.status === "error") {
                setProblem(message.detail ?? "Browser viewer stopped. Reconnect to try again.");
              }
              return;
            case "control":
              onControl?.({
                canOperate: message.canOperate,
                controller: message.controller,
                generation: message.generation,
                dialog: message.dialog,
              });
              return;
            case "viewport":
              onViewport?.({ width: message.width, height: message.height });
              return;
            case "gone":
              setGone(true);
              setProblem(null);
              return;
            case "hostSetup":
              setSetup({ need: message.need, command: message.command });
              return;
            case "unavailable":
              setProblem(message.reason || "Browser preview is unavailable on the engine.");
              return;
            case "unauthorized":
              refusalsRef.current += 1;
              if (refusalsRef.current >= MAX_REFUSALS) {
                setProblem("Stream access was refused. Reconnect to try again.");
              } else {
                retryPreviewStreamAccess(
                  registry,
                  environmentId,
                  500 * 2 ** (refusalsRef.current - 1),
                );
              }
              return;
          }
        }}
      />
      {paused && painted && !gone && problem === null && setup === null && (
        <View style={styles.browserPausedPill}>
          <AppText style={[styles.small, styles.muted]}>Paused</AppText>
        </View>
      )}
      {!painted && !gone && problem === null && setup === null && (
        <View style={styles.browserOverlay} pointerEvents="none">
          <AppText style={styles.muted}>Connecting to tab...</AppText>
        </View>
      )}
      {gone && (
        <View style={styles.browserOverlay}>
          <AppText style={styles.bold}>Tab closed</AppText>
          <AppText style={[styles.small, styles.muted]}>The agent closed this browser tab.</AppText>
          {onNextTab !== undefined && (
            <Pressable accessibilityRole="button" onPress={onNextTab} style={styles.quietButton}>
              <AppText style={styles.bold}>Next tab</AppText>
            </Pressable>
          )}
        </View>
      )}
      {problem !== null && !gone && setup === null && (
        <View style={styles.browserOverlay}>
          <AppText style={styles.error}>{problem}</AppText>
          <Pressable accessibilityRole="button" onPress={retry} style={styles.quietButton}>
            <AppText style={styles.bold}>Retry</AppText>
          </Pressable>
        </View>
      )}
      {setup !== null && (
        <View style={styles.browserOverlay}>
          <AppText style={[styles.small, styles.muted]}>
            {previewStreamHostSetupMessage(setup)}
          </AppText>
          <AppText selectable style={styles.browserCommandBox}>
            {setup.command}
          </AppText>
          <Pressable accessibilityRole="button" onPress={retry} style={styles.quietButton}>
            <AppText style={styles.bold}>Retry</AppText>
          </Pressable>
        </View>
      )}
    </View>
  );
}
