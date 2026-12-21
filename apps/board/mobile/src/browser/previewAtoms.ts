import { useAtomValue } from "@effect/atom-react";
import { PREVIEW_STREAM_BASE_PATH } from "@t3tools/client-runtime/preview/server-browser-stream";
import {
  type DeviceHubAccess,
  resolveDeviceHubAccess,
} from "@t3tools/client-runtime/state/deviceHubAccess";
import { EnvironmentId, type PreviewSessionSnapshot, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import { useMemo } from "react";

import type { ShownBoard } from "../board/BoardFrame";
import { familyThreadsAtom, inFamily, useFamilyMount } from "../board/family";
import { environmentSession, environmentSnapshot, previewEnvironment } from "../connection/engine";
import { connectionAtomRuntime } from "../connection/runtime";
import {
  type AgentTabRef,
  type BoardBrowserTab,
  boardBrowserTabFromSession,
  collectBoardPreviewThreads,
} from "./boardPreviewThreads";

const NO_SESSIONS: ReadonlyArray<PreviewSessionSnapshot> = [];
const NO_TABS: ReadonlyArray<BoardBrowserTab> = [];
const NO_TABS_ATOM = Atom.make(NO_TABS).pipe(Atom.withLabel("board-mobile-preview-tabs:none"));
const NO_SESSIONS_ATOM = Atom.make(NO_SESSIONS).pipe(
  Atom.withLabel("board-mobile-preview-sessions:none"),
);

/** Shared across BrowserScreen (wide) and BrowserSheet (phone) so fold/unfold keeps the tab. */
export const selectedBrowserTabAtom = Atom.make<AgentTabRef | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("board-mobile-selected-browser-tab"),
);

export const browserSheetOpenAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("board-mobile-browser-sheet-open"),
);

export function openBrowserTab(
  registry: AtomRegistry.AtomRegistry,
  tab: AgentTabRef | null,
  wide: boolean,
): void {
  if (tab !== null) registry.set(selectedBrowserTabAtom, tab);
  if (!wide) registry.set(browserSheetOpenAtom, true);
}

export function closeBrowserSheet(registry: AtomRegistry.AtomRegistry): void {
  registry.set(browserSheetOpenAtom, false);
}

const previewStreamNotBeforeAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(0).pipe(Atom.withLabel(`board-mobile-preview-not-before:${environmentId}`)),
);

export function retryPreviewStreamAccess(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  delayMs: number,
): void {
  registry.set(previewStreamNotBeforeAtom(environmentId), Date.now() + Math.max(0, delayMs));
  registry.refresh(previewStreamAccessAtom(environmentId));
}

export const previewStreamAccessAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime
    .atom((get) => {
      const prepared = Option.getOrNull(
        get(environmentSession.preparedConnectionValueAtom(environmentId)),
      );
      if (prepared === null) return Effect.never;
      const notBefore = get(previewStreamNotBeforeAtom(environmentId));
      const waitMs = Math.max(0, notBefore - Date.now());
      return Effect.gen(function* () {
        if (waitMs > 0) yield* Effect.sleep(waitMs);
        return yield* resolveDeviceHubAccess({ prepared, hubBasePath: PREVIEW_STREAM_BASE_PATH });
      });
    })
    .pipe(
      Atom.setIdleTTL(60_000),
      Atom.withLabel(`board-mobile-preview-stream-access:${environmentId}`),
    ),
);

export function usePreviewStreamAccess(environmentId: EnvironmentId): DeviceHubAccess | null {
  const result = useAtomValue(previewStreamAccessAtom(environmentId));
  return AsyncResult.isSuccess(result) ? result.value : null;
}

const threadPreviewSessionsAtom = Atom.family((key: string) =>
  Atom.make((get): ReadonlyArray<PreviewSessionSnapshot> => {
    const sep = key.indexOf("\0");
    if (sep === -1) return NO_SESSIONS;
    const environmentId = EnvironmentId.make(key.slice(0, sep));
    const threadId = key.slice(sep + 1);
    const list = previewEnvironment.list({
      environmentId,
      input: { threadId: ThreadId.make(threadId) },
    });
    get.subscribe(previewEnvironment.events({ environmentId, input: {} }), (event) => {
      if (AsyncResult.isSuccess(event) && event.value.threadId === threadId) get.refresh(list);
    });
    const result = get(list);
    if (!AsyncResult.isSuccess(result)) return NO_SESSIONS;
    return result.value.sessions.filter((session) => session.runtime === "server");
  }).pipe(Atom.setIdleTTL(30_000), Atom.withLabel(`board-mobile-preview-sessions:${key}`)),
);

/** Single-thread tab lookup for ThreadActivity while its modal is open. */
export function useThreadPreviewTabCount(
  environmentId: EnvironmentId,
  threadId: string,
  enabled: boolean,
) {
  const sessions = useAtomValue(
    enabled ? threadPreviewSessionsAtom(`${environmentId}\0${threadId}`) : NO_SESSIONS_ATOM,
  );
  return { count: sessions.length, firstTabId: sessions[0]?.tabId ?? null };
}

/** Board-wide session discovery, mounted only while BrowserScreen or BrowserSheet is active. */
export function useBoardPreviewTabs(
  choice: ShownBoard | null,
  active: boolean,
): ReadonlyArray<BoardBrowserTab> {
  const environmentId = choice?.project.environmentId ?? null;
  const board = choice?.listed.board ?? null;
  const rootId = board?.orchestratorThreadId ?? null;
  const enabled = active && choice !== null && environmentId !== null && board !== null;
  useFamilyMount(enabled ? rootId : null);
  const threadsAtom = useMemo(
    () =>
      !enabled || choice === null || environmentId === null || board === null
        ? NO_TABS_ATOM
        : Atom.make((get): ReadonlyArray<BoardBrowserTab> => {
            const family =
              rootId === null
                ? []
                : (get(familyThreadsAtom(environmentId)) ?? []).filter((thread) =>
                    inFamily(thread, rootId),
                  );
            const snapshotThreads = get(environmentSnapshot(environmentId))?.threads ?? [];
            const targets = collectBoardPreviewThreads({
              orchestratorThreadId: rootId,
              family,
              freeAgents: board.freeAgents ?? [],
              snapshotThreads,
            });
            return targets.flatMap((target) =>
              get(threadPreviewSessionsAtom(`${environmentId}\0${target.threadId}`)).map(
                (session) => boardBrowserTabFromSession(target.title, session),
              ),
            );
          }).pipe(Atom.withLabel(`board-mobile-preview-tabs:${choice.key}`)),
    [board, choice, enabled, environmentId, rootId],
  );
  return useAtomValue(threadsAtom);
}
