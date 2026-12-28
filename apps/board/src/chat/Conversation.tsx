import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { deriveThreadQueueWorkflowState } from "@t3tools/client-runtime/state/thread-workflows";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { createPortal } from "react-dom";
import {
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { dockSlotAtom, panelAtom } from "../browser/panel";
import { environmentThreads, useEnvironmentThread } from "../state/threads";
import { useArtifacts } from "../artifacts/ArtifactsContext";
import { pastedFiles } from "./attachments";
import { queueRows } from "./queue";
import { ArtifactLookup, ArtifactLookupContext } from "./artifactLookup";
import { setThreadShown, threadKey } from "./chatThread";
import type { ChatSubject } from "./chatSubject";
import { Composer } from "./Composer";
import { forwardFilesToComposer } from "./composerHandoff";
import { timelineSource } from "./projectionSource";
import {
  isBrief,
  isRunLive,
  type PendingSend,
  pendingRow,
  pendingSends,
  type TimelineSource,
  timelineRows,
} from "./timeline";
import { TimelineRowView } from "./TimelineRowView";
import { SkillsContext, useThreadSkills } from "./skills";
import { MARK_TOKENS, watchTokens } from "./tokenMarks";

const NO_UNSUBSCRIBE = () => undefined;
const EMPTY: TimelineSource = { runs: [], messages: [], items: [] };

/** A thread, streamed, with the box that sends a follow-up or stops the turn. */
export function Conversation({
  project,
  chat,
  threadId,
}: {
  project: EnvironmentProject;
  chat: ChatSubject;
  threadId: ThreadId;
}) {
  const registry = useContext(RegistryContext);
  const { environmentId } = project;
  const state = useEnvironmentThread(environmentId, threadId);
  const projection = Option.getOrNull(state.data);
  const live = projection !== null && isRunLive(projection);
  const source = useMemo(
    () => (projection === null ? null : timelineSource(projection)),
    [projection],
  );
  const echoed = useMemo(() => (source === null ? [] : timelineRows(source)), [source]);
  const [sends, setSends] = useState<ReadonlyArray<PendingSend>>([]);
  const kept = pendingSends(source ?? EMPTY, sends);
  if (kept !== sends) setSends(kept);
  const pending = useMemo(
    () => kept.filter((send) => send.threadId === threadId),
    [kept, threadId],
  );
  const failed = useMemo(() => pending.filter((send) => send.state.kind === "failed"), [pending]);
  const rows = failed.length === 0 ? echoed : [...echoed, ...failed.map(pendingRow)];
  const workflow = useMemo(
    () => (projection === null ? null : deriveThreadQueueWorkflowState(projection)),
    [projection],
  );
  const queue = useMemo(
    () =>
      queueRows(
        source ?? EMPTY,
        workflow?.queuedRuns.map(({ messageId, text, run, message }) => ({
          messageId,
          text,
          runId: run.id,
          editable: message?.context?.guest === undefined,
        })) ?? [],
        pending,
        live,
      ),
    [source, workflow, pending, live],
  );
  const dock = useAtomValue(dockSlotAtom);
  const panel = useAtomValue(panelAtom);
  const threadShown = chat.kind === "agent" || (panel.open && panel.tab === "chat");
  // The composer renders once into this node, which moves between the dock and the panel, so a
  // move keeps its draft (the reverse-portal pattern, github.com/httptoolkit/react-reverse-portal).
  const [host] = useState(() => {
    const node = document.createElement("div");
    node.style.display = "contents";
    return node;
  });
  const inline = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const parent = threadShown ? inline.current : dock;
    if (parent === null || host.parentNode === parent) return;
    // Moving a node blurs whatever it holds, so the focus goes back after the move.
    const focused = host.contains(document.activeElement) ? document.activeElement : null;
    parent.append(host);
    if (focused instanceof HTMLElement) focused.focus();
  }, [host, threadShown, dock]);
  useLayoutEffect(() => () => host.remove(), [host]);
  const failure = Option.getOrNull(state.error);
  const { all: artifacts, open: openArtifact } = useArtifacts();
  const lookup = useMemo(() => new ArtifactLookup(), []);
  useLayoutEffect(() => lookup.update(artifacts, openArtifact), [lookup, artifacts, openArtifact]);
  const skills = useThreadSkills(project, projection?.thread.modelSelection.instanceId);

  // A token is stamped as it reaches the thread state, ahead of the render that paints it.
  const stateAtom = environmentThreads.stateAtom(environmentId, threadId);
  useSyncExternalStore(
    useCallback(
      () => (MARK_TOKENS ? watchTokens(registry, stateAtom) : NO_UNSUBSCRIBE),
      [registry, stateAtom],
    ),
    () => null,
  );

  // Follows the newest row while the reader is at the bottom, and stays put once they scroll up.
  // It runs after every commit, because a streaming reply grows a row without adding one.
  const scroller = useRef<HTMLDivElement | null>(null);
  const atBottom = useRef(true);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element !== null && atBottom.current) element.scrollTop = element.scrollHeight;
  });

  return (
    <SkillsContext value={skills}>
      <ArtifactLookupContext value={lookup}>
        <div
          ref={scroller}
          tabIndex={-1}
          data-testid="orchestrator-timeline"
          onPaste={(event) => {
            const pasted = pastedFiles(
              Array.from(event.clipboardData.files),
              event.clipboardData.getData("text/plain"),
            );
            if (pasted.length === 0) return;
            if (forwardFilesToComposer(pasted)) event.preventDefault();
          }}
          onScroll={(event) => {
            const element = event.currentTarget;
            atBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
          }}
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3"
        >
          {projection === null && failure !== null && (
            <p role="alert" className="text-red-400">
              {failure}
            </p>
          )}
          {projection === null && failure === null && (
            <p className="text-faint">
              {chat.kind === "orchestrator"
                ? "Connecting to the orchestrator"
                : "Reading the thread"}
            </p>
          )}
          {rows.map((row, index) => (
            <TimelineRowView
              key={row.id}
              row={row}
              brief={
                chat.kind === "orchestrator" && isBrief(row, index, state.history.hasMoreHistory)
              }
              environmentId={environmentId}
              threadId={threadId}
            />
          ))}
          {live && rows.at(-1)?.kind === "user" && pending.at(-1)?.state.kind !== "failed" && (
            <p className="text-faint">Thinking</p>
          )}
        </div>
        <div
          ref={inline}
          className={threadShown ? "shrink-0 border-t border-line p-2" : "hidden"}
        />
        {createPortal(
          <Composer
            project={project}
            chat={chat}
            threadShown={threadShown}
            onToggleThread={
              chat.kind === "orchestrator"
                ? () =>
                    void setThreadShown(
                      registry,
                      threadKey(project.id, chat.listed.folder),
                      !threadShown,
                    )
                : null
            }
            threadId={threadId}
            projection={projection}
            live={live}
            failed={failed}
            queue={queue}
            steer={workflow?.canPromoteToSteer === true ? (workflow.activeRun?.id ?? null) : null}
            setSends={setSends}
          />,
          host,
        )}
      </ArtifactLookupContext>
    </SkillsContext>
  );
}
