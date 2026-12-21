import type {
  PreviewStreamControl,
  PreviewStreamViewport,
} from "@t3tools/client-runtime/preview/server-browser-stream";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext, useState } from "react";
import { Linking } from "react-native";

import type { ShownBoard } from "../board/BoardFrame";
import type { AgentTabRef, BoardBrowserTab } from "./boardPreviewThreads";
import { safeExternalUrl } from "./externalUrl";
import {
  previewStreamAccessAtom,
  selectedBrowserTabAtom,
  useBoardPreviewTabs,
} from "./previewAtoms";

export function useBrowserViewerState(choice: ShownBoard | null, active: boolean) {
  const registry = useContext(RegistryContext);
  const { tabs, loaded } = useBoardPreviewTabs(choice, active);
  const selected = useAtomValue(selectedBrowserTabAtom);
  const [watched, setWatched] = useState<BoardBrowserTab | null>(null);
  const [paused, setPaused] = useState(false);
  const [reconnectKey, setReconnectKey] = useState(0);
  const [control, setControl] = useState<PreviewStreamControl | null>(null);
  const [viewport, setViewport] = useState<PreviewStreamViewport | null>(null);

  const liveTab =
    selected !== null
      ? (tabs.find((tab) => tab.threadId === selected.threadId && tab.tabId === selected.tabId) ??
        null)
      : watched !== null
        ? (tabs.find((tab) => tab.threadId === watched.threadId && tab.tabId === watched.tabId) ??
          null)
        : (tabs[0] ?? null);
  if (
    liveTab !== null &&
    (watched?.threadId !== liveTab.threadId || watched?.tabId !== liveTab.tabId)
  ) {
    setWatched(liveTab);
  }
  const matchesWatched =
    selected === null ||
    (watched !== null &&
      watched.threadId === selected.threadId &&
      watched.tabId === selected.tabId);
  const keepingWatched = liveTab === null && watched !== null && matchesWatched;
  const missingSelected = loaded && keepingWatched;
  const activeTab = liveTab ?? (keepingWatched ? watched : (tabs[0] ?? null));
  const externalUrl = activeTab === null ? null : safeExternalUrl(activeTab.url);
  const nextTab = tabs.find(
    (tab) =>
      activeTab === null || tab.threadId !== activeTab.threadId || tab.tabId !== activeTab.tabId,
  );

  const selectTab = (tab: AgentTabRef) => {
    setPaused(false);
    setWatched(null);
    registry.set(selectedBrowserTabAtom, tab);
  };

  const reset = () => {
    setPaused(false);
    setWatched(null);
  };

  const reconnect = () => {
    if (choice === null) return;
    setPaused(false);
    setWatched(null);
    registry.refresh(previewStreamAccessAtom(choice.project.environmentId));
    setReconnectKey((key) => key + 1);
  };

  const togglePaused = () => setPaused((current) => !current);

  const openExternally = () => {
    if (externalUrl !== null) void Linking.openURL(externalUrl).catch(() => undefined);
  };

  return {
    tabs,
    loaded,
    activeTab,
    missingSelected,
    nextTab,
    paused,
    togglePaused,
    reconnectKey,
    reconnect,
    control,
    setControl,
    viewport,
    setViewport,
    externalUrl,
    openExternally,
    selectTab,
    reset,
  };
}
