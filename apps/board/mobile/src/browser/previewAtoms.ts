import { useAtomValue } from "@effect/atom-react";
import { PREVIEW_STREAM_BASE_PATH } from "@t3tools/client-runtime/preview/server-browser-stream";
import { resolveDeviceHubAccess } from "@t3tools/client-runtime/state/deviceHubAccess";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { PreviewSessionSnapshot } from "@t3tools/contracts/preview";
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

interface ThreadSessionsState {
  readonly sessions: ReadonlyArray<PreviewSessionSnapshot>;
  readonly loaded: boolean;
}

export interface BoardPreviewTabsState {
  readonly tabs: ReadonlyArray<BoardBrowserTab>;
  readonly loaded: boolean;
}

const NO_SESSIONS: ThreadSessionsState = { sessions: [], loaded: false };
const EMPTY_TABS: BoardPreviewTabsState = { tabs: [], loaded: false };
const NO_TABS_ATOM = Atom.make(EMPTY_TABS).pipe(Atom.withLabel("board-mobile-preview-tabs:none"));
const NO_SESSIONS_ATOM = Atom.make(NO_SESSIONS).pipe(
  Atom.withLabel("board-mobile-preview-sessions:none"),
);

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

export function usePreviewStreamAccess(environmentId: EnvironmentId) {
  const result = useAtomValue(previewStreamAccessAtom(environmentId));
  return {
    access: AsyncResult.isSuccess(result) ? result.value : null,
    failed: AsyncResult.isFailure(result),
  };
}

const threadPreviewSessionsAtom = Atom.family((key: string) =>
  Atom.make((get): ThreadSessionsState => {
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
    return {
      sessions: result.value.sessions.filter((session) => session.runtime === "server"),
      loaded: true,
    };
  }).pipe(Atom.setIdleTTL(30_000), Atom.withLabel(`board-mobile-preview-sessions:${key}`)),
);

export function useThreadPreviewTabCount(
  environmentId: EnvironmentId,
  threadId: string,
  enabled: boolean,
) {
  const state = useAtomValue(
    enabled ? threadPreviewSessionsAtom(`${environmentId}\0${threadId}`) : NO_SESSIONS_ATOM,
  );
  return { count: state.sessions.length, firstTabId: state.sessions[0]?.tabId ?? null };
}

export function useBoardPreviewTabs(
  choice: ShownBoard | null,
  active: boolean,
): BoardPreviewTabsState {
  const environmentId = choice?.project.environmentId ?? null;
  const choiceKey = choice?.key ?? null;
  const board = choice?.listed.board ?? null;
  const rootId = board?.orchestratorThreadId ?? null;
  const freeAgents = board?.freeAgents ?? null;
  const enabled = active && choiceKey !== null && environmentId !== null && board !== null;
  useFamilyMount(enabled ? rootId : null);
  const threadsAtom = useMemo(
    () =>
      !enabled || choiceKey === null || environmentId === null
        ? NO_TABS_ATOM
        : Atom.make((get): BoardPreviewTabsState => {
            const familyRows = rootId === null ? [] : get(familyThreadsAtom(environmentId));
            const familyLoaded = rootId === null || familyRows !== undefined;
            const family = (familyRows ?? []).filter(
              (thread) => rootId !== null && inFamily(thread, rootId),
            );
            const snapshotThreads = get(environmentSnapshot(environmentId))?.threads ?? [];
            const targets = collectBoardPreviewThreads({
              orchestratorThreadId: rootId,
              family,
              freeAgents: freeAgents ?? [],
              snapshotThreads,
            });
            const states = targets.map((target) => ({
              title: target.title,
              state: get(threadPreviewSessionsAtom(`${environmentId}\0${target.threadId}`)),
            }));
            return {
              tabs: states.flatMap(({ title, state }) =>
                state.sessions.map((session) => boardBrowserTabFromSession(title, session)),
              ),
              loaded: familyLoaded && states.every(({ state }) => state.loaded),
            };
          }).pipe(Atom.withLabel(`board-mobile-preview-tabs:${choiceKey}`)),
    [choiceKey, enabled, environmentId, freeAgents, rootId],
  );
  return useAtomValue(threadsAtom);
}
