import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { TriangleAlert } from "lucide-react";
import { type MouseEvent, useContext, useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

import { ArtifactsProvider } from "../artifacts/ArtifactsContext";
import { CallCards } from "../calls/CallCards";
import { CallEditor } from "../calls/CallEditor";
import { useBoardArtifacts } from "../artifacts/useBoardArtifacts";
import { chatSlotAtom, chooseTicket, ticketChoiceAtom, ticketSlotAtom } from "../browser/panel";
import { agentFile, cardFile, sendToChatError, sendToComposer } from "../chat/cardAttachment";
import { OrchestratorPanel } from "../chat/OrchestratorPanel";
import { MainTabs } from "../files/MainTabs";
import type { CallEvent, CardState, FreeAgent } from "../domain/board";
import { mergeTicketKey } from "../domain/readiness";
import { useQualityGates } from "../state/reviews";
import { applyThreadShown, threadKey, threadShownAtom } from "../chat/chatThread";
import { fileBoxesAtom, filterFlipsAtom, frameOrderAtom } from "./boardUi";
import { useThreadFamily } from "../state/family";
import { clockAtom, PrProvider } from "../state/prStatus";
import { focusedCardAtom, useBoardForYou } from "../foryou/forYouAtoms";
import { addDocs } from "../chat/attachmentUploads";
import { countBuilders, countCloud } from "../state/boardModel";
import { FreeAgents } from "./FreeAgents";
import { useBoardView } from "../state/boardView";
import { defaultOrchestratorAtom } from "../state/defaultOrchestrator";
import { issuePullAtom } from "../issues/issuePull";
import { keptWorktreesAtom } from "../worktrees/mergeCleanupAtoms";
import type { ValidBoard } from "../store/boardFiles";
import { openAgentPanel } from "./agentPanel";
import { recordMenu, recorderAtom, splitHere } from "../calls/callAtoms";
import { callMenuItems } from "../calls/moveMenu";
import { useBoardCalls } from "../calls/useProjectCalls";
import { editSavedCall, moveFreeAgent, setCardState, startFreeAgent } from "../state/boardCards";
import { agentRowCounts, archivedBesideLanes, splitCards } from "../state/cardStates";
import { ContextMenu } from "../ui/ContextMenu";
import type { PopMenuItem } from "../ui/MenuList";
import { FREE_CARD } from "./FreeAgentCard";
import { AgentPanel } from "./AgentPanel";
import { BoardSections } from "./BoardSections";
import { ForYouLane } from "./ForYouLane";
import { ForYouPage } from "./ForYouPage";
import { Lanes } from "./Lanes";
import {
  besideLanes,
  canvasNotes,
  draggedNotes,
  forYouHeight,
  hiddenFilters,
  LANE_GAP,
  layoutBoard,
  ORCHESTRATOR_BOX,
  pinnedPaths,
  withCards,
} from "./layout";
import { OrchestratorCard } from "./OrchestratorCard";
import { TicketPanel } from "./TicketPanel";
import { useStoreErrorReports } from "./useStoreErrorReports";
import { Viewport } from "./Viewport";

const NO_ORDER = {};
const NO_BOXES = {};
const NO_STATES: Readonly<{ [key: string]: CardState }> = {};
const NO_FREE: ReadonlyArray<FreeAgent> = [];

interface CardMenu {
  readonly at: { readonly x: number; readonly y: number };
  readonly label: string;
  readonly items: ReadonlyArray<PopMenuItem>;
}

/** A leaf, so the orchestrator's streaming state re-renders only this and not the board. */
function StoreErrorReports(props: Parameters<typeof useStoreErrorReports>[0]) {
  useStoreErrorReports(props);
  return null;
}

/** A board's orchestrator card and lanes on the canvas, the ticket tab and the orchestrator's chat, which draw in the side panel. Open files are tabs over the canvas. */
export function BoardScreen({
  project,
  listed,
}: {
  project: EnvironmentProject;
  listed: ValidBoard;
}) {
  const registry = useContext(RegistryContext);
  const stored = useAtomValue(threadShownAtom)[threadKey(project.id, listed.folder)] ?? false;
  useLayoutEffect(() => applyThreadShown(registry, stored), [registry, stored]);
  const [dropError, setDropError] = useState<string | null>(null);
  const [cardError, setCardError] = useState<string | null>(null);
  const [sendFailed, setSendFailed] = useState(false);
  const [menu, setMenu] = useState<CardMenu | null>(null);
  const [editing, setEditing] = useState<CallEvent | null>(null);
  const { board } = listed;
  const cardNotice = cardError ?? sendToChatError(sendFailed, board.orchestratorThreadId);
  const {
    model: fullModel,
    issue,
    stats,
    decisions,
    additions: allAdditions,
    overlay,
    docs,
  } = useBoardView(project, listed);
  const cardStates = board.cardStates ?? NO_STATES;
  const savedBoxes = useAtomValue(fileBoxesAtom)[board.id] ?? NO_BOXES;
  const pins = pinnedPaths(savedBoxes);
  const notes = useMemo(
    () => canvasNotes(allAdditions, pins, cardStates),
    [allAdditions, pins, cardStates],
  );
  const additions = notes.shown;
  const freeAgents = board.freeAgents ?? NO_FREE;
  const projectCalls = useBoardCalls(project.id, listed);
  const { calls, callStates, folderOf } = projectCalls;
  const now = useAtomValue(clockAtom);
  const recorder = useAtomValue(recorderAtom);
  // Subscribing loads the saved value; a first registry.get would read the empty default.
  const savedDefault = useAtomValue(defaultOrchestratorAtom);
  const unarchived = calls.filter((call) => callStates[call.id] !== "archived");
  const callSplit = splitHere(unarchived, now, recorder);
  const cards = useMemo(
    () => splitCards(fullModel, freeAgents, cardStates, now),
    [fullModel, freeAgents, cardStates, now],
  );
  const { model } = cards;
  const saveCard = (key: string, state: CardState | null) =>
    void setCardState(registry, project, folderOf(key), key, state).then(setCardError);
  const recordItems = recordMenu(
    registry,
    project,
    listed,
    projectCalls.boards.length,
    setCardError,
  );
  const recordMore = (event: MouseEvent) =>
    setMenu({
      at: { x: event.clientX, y: event.clientY },
      label: "Record",
      items: recordItems.more,
    });
  const openCardMenu = (event: MouseEvent, key: string, label: string, ticket: boolean) => {
    event.preventDefault();
    event.stopPropagation();
    const inDone = [...cards.agents.done, ...cards.doneFree].some(
      (agent) => agent.threadId === key,
    );
    const ticketless = fullModel.unassigned.some((agent) => agent.threadId === key);
    const view = ticket
      ? Object.values(fullModel.lanes)
          .flat()
          .find((entry) => entry.ticket.key === key)
      : undefined;
    const file = () =>
      view === undefined
        ? agentFile(
            fullModel.unassigned.find((agent) => agent.threadId === key) ?? { threadId: key },
          )
        : cardFile(view.ticket);
    setMenu({
      at: { x: event.clientX, y: event.clientY },
      label: `${label} actions`,
      items: [
        {
          label: "Send to chat",
          onSelect: () => {
            setCardError(null);
            setSendFailed(!sendToComposer(file()));
          },
        },
        ...(ticket
          ? []
          : [
              inDone
                ? {
                    label: "Move out of Done",
                    onSelect: () => saveCard(key, ticketless ? "todo" : null),
                  }
                : { label: "Move to Done", onSelect: () => saveCard(key, "done") },
            ]),
        { label: "Archive", onSelect: () => saveCard(key, "archived") },
      ],
    });
  };
  const openCallMenu = (event: MouseEvent, call: CallEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const at = { x: event.clientX, y: event.clientY };
    setMenu({
      at,
      label: `${call.title} actions`,
      items: callMenuItems({
        registry,
        project,
        listed,
        boards: projectCalls.boards,
        call,
        folder: folderOf(call.id),
        done: callStates[call.id] === "done",
        saveCard,
        edit: setEditing,
        open: (items) => setMenu({ at, label: "Move to board", items }),
        report: setCardError,
      }),
    });
  };
  const archived = useMemo(
    () => [...cards.archived, ...archivedBesideLanes(calls, callStates), ...notes.hidden],
    [cards.archived, calls, callStates, notes.hidden],
  );
  useAtomValue(issuePullAtom(`${project.id}/${listed.folder}`));
  const order = useAtomValue(frameOrderAtom)[board.id] ?? NO_ORDER;
  const forYou = useBoardForYou(project, listed);
  const artifacts = useBoardArtifacts(project, listed, fullModel);
  const flips = useAtomValue(filterFlipsAtom(board.id));
  const hidden = useMemo(() => hiddenFilters(new Set(flips.split(","))), [flips]);
  const agentRows = useMemo(() => agentRowCounts(cards), [cards]);
  const cloud = useMemo(() => countCloud(fullModel, now), [fullModel, now]);
  const cardLines = stats.problems.length + (cloud.running + cloud.unknown > 0 ? 1 : 0);
  const layout = useMemo(() => {
    const laid = layoutBoard(
      model,
      order,
      forYouHeight(forYou.views),
      hidden,
      draggedNotes(additions, savedBoxes),
      cardLines,
      agentRows,
      now,
    );
    return { ...laid, content: withCards(laid.content, cards.free, FREE_CARD) };
  }, [
    model,
    order,
    forYou.views,
    hidden,
    additions,
    savedBoxes,
    cardLines,
    agentRows,
    cards.free,
    now,
  ]);
  const family = useThreadFamily(project.environmentId, board.orchestratorThreadId);
  const builders = useMemo(
    () => countBuilders(fullModel, board.orchestratorThreadId ?? ""),
    [fullModel, board.orchestratorThreadId],
  );
  const tickets = useMemo(() => Object.values(fullModel.lanes).flat(), [fullModel]);
  const keptWorktrees = useAtomValue(keptWorktreesAtom(`${project.id}/${listed.folder}`));
  const checks = useQualityGates(board.reviewTemplate);
  const prContext = useMemo(() => {
    const keys = tickets.map((view) => view.ticket.key);
    const mergeOrderNotes = new Map<string, string>();
    // Cards run oldest first, so a later approval for a ticket replaces an earlier one.
    for (const { card } of forYou.views) {
      if (card.origin !== "file" || card.item.kind !== "merge_approval") continue;
      const key = mergeTicketKey(card.item, keys);
      const note = card.item.conditions.parent_ready.note;
      if (key !== null && note != null) mergeOrderNotes.set(key, note);
    }
    return {
      project,
      folder: listed.folder,
      orchestratorThreadId: board.orchestratorThreadId ?? "",
      family,
      tickets,
      mergeOrderNotes,
      keptWorktrees,
      decisions,
      additions,
      overlay,
      checks,
    };
  }, [
    project,
    listed.folder,
    board.orchestratorThreadId,
    family,
    tickets,
    forYou.views,
    keptWorktrees,
    decisions,
    additions,
    overlay,
    checks,
  ]);
  const chatSlot = useAtomValue(chatSlotAtom);
  const ticketSlot = useAtomValue(ticketSlotAtom);
  const choice = useAtomValue(ticketChoiceAtom);
  const focused = useAtomValue(focusedCardAtom);
  const focusedId =
    focused?.boardId === board.id && forYou.views.some((view) => view.card.id === focused.cardId)
      ? focused.cardId
      : null;
  return (
    <ArtifactsProvider value={artifacts}>
      <PrProvider value={prContext}>
        <div className="relative flex h-full min-h-0">
          <StoreErrorReports
            environmentId={project.environmentId}
            orchestratorThreadId={board.orchestratorThreadId}
            boardId={board.id}
            errors={[
              ...(issue === null ? [] : [issue.message]),
              ...stats.problems,
              ...forYou.problems.map(
                (problem) => `foryou.jsonl line ${problem.line}: ${problem.message}`,
              ),
            ]}
          />
          <AgentPanel project={project} model={fullModel} freeAgents={freeAgents} />
          <MainTabs
            files={artifacts.files}
            ticketPage={
              <TicketPanel environmentId={project.environmentId} model={fullModel} page />
            }
            cardPage={<ForYouPage project={project} listed={listed} forYou={forYou} />}
          >
            <Viewport
              content={layout.content}
              onDropFiles={(files) =>
                void addDocs(registry, project, listed, files).then(setDropError)
              }
              onEmptyMenu={(screen, point) =>
                setMenu({
                  at: screen,
                  label: "Canvas actions",
                  items: [
                    {
                      label: "Start agent",
                      onSelect: () =>
                        void startFreeAgent(registry, project, listed, point, savedDefault).then(
                          setCardError,
                        ),
                    },
                    ...(recorder === null ? [] : [recordItems.main, ...recordItems.more]),
                  ],
                })
              }
            >
              <div
                className="absolute flex items-start"
                style={{ left: ORCHESTRATOR_BOX.x, top: ORCHESTRATOR_BOX.y, gap: LANE_GAP }}
              >
                <div className="flex" style={{ gap: LANE_GAP }}>
                  <OrchestratorCard
                    project={project}
                    listed={listed}
                    stats={{ ...stats, forYouOpen: forYou.open }}
                    builders={builders}
                    cloud={cloud}
                    hidden={hidden}
                    docs={docs}
                    doneCount={
                      agentRows.done + model.lanes.merged.length + model.lanes.off_path.length
                    }
                    todoAgents={agentRows.todo}
                    archived={archived}
                  />
                  <CallCards
                    project={project}
                    folder={listed.folder}
                    shown={callSplit.shown}
                    later={callSplit.later}
                    states={callStates}
                    projectCalls={projectCalls.projectCalls}
                    projectIssue={projectCalls.issue}
                    onRecord={recordItems.main.onSelect}
                    onRecordMore={recordMore}
                    onMenu={openCallMenu}
                  />
                </div>
                <BoardSections
                  project={project}
                  listed={listed}
                  hidden={hidden}
                  calls={callSplit.finished}
                  archived={archived}
                  onUnarchive={(key) => saveCard(key, null)}
                />
              </div>
              <Lanes
                layout={layout}
                model={model}
                boardId={board.id}
                forYouOpen={forYou.open}
                queued={builders >= stats.builderCap}
                forYouLane={
                  <ForYouLane
                    project={project}
                    listed={listed}
                    forYou={forYou}
                    focusedId={focusedId}
                  />
                }
                choice={choice}
                onChoose={(next) => chooseTicket(registry, next)}
                onOpenAgent={(agentId, ticketKey) => {
                  registry.set(ticketChoiceAtom, { agentId, ticketKey });
                  openAgentPanel(registry, agentId);
                }}
                agents={cards.agents}
                doneFree={cards.doneFree}
                agentRows={agentRows}
                onCardMenu={openCardMenu}
                now={now}
              />
              <FreeAgents
                project={project}
                model={fullModel}
                all={freeAgents}
                shown={cards.free}
                orchestratorThreadId={board.orchestratorThreadId}
                now={now}
                place={(at) => besideLanes(at, FREE_CARD, layout)}
                onMove={(agent) =>
                  void moveFreeAgent(registry, project, listed, agent).then(setCardError)
                }
                onMenu={(event, threadId) => openCardMenu(event, threadId, "Agent", false)}
              />
            </Viewport>
            <div className="absolute bottom-3.5 left-3.5 z-10 flex max-w-[60%] flex-col gap-2">
              {(
                [
                  ["drop-error", dropError],
                  ["card-error", cardNotice],
                ] as const
              ).map(([testId, text]) =>
                text === null ? null : (
                  <p
                    key={testId}
                    role="alert"
                    data-testid={testId}
                    className="rounded-lg border border-red-400/40 bg-panel px-3 py-2 break-words text-red-300 shadow-panel"
                  >
                    {text}
                  </p>
                ),
              )}
              {issue !== null && (
                <div
                  role="alert"
                  data-testid="tickets-banner"
                  className="flex items-start gap-2 rounded-lg border border-red-400/40 bg-panel px-3 py-2 text-red-300 shadow-panel"
                >
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <div className="min-w-0">
                    <p className="font-semibold">
                      tickets.json has a bad {issue.fields.length === 1 ? "field" : "fields"}
                      {issue.fields.length > 0 ? `: ${issue.fields.join(", ")}` : ""}. Showing the
                      last valid layout.
                    </p>
                    <p className="text-[11px] break-words text-red-300/80">{issue.message}</p>
                  </div>
                </div>
              )}
              {forYou.problems.length > 0 && (
                <div
                  role="alert"
                  data-testid="foryou-banner"
                  className="flex items-start gap-2 rounded-lg border border-red-400/40 bg-panel px-3 py-2 text-red-300 shadow-panel"
                >
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <div className="min-w-0">
                    <p className="font-semibold">
                      foryou.jsonl has a bad {forYou.problems.length === 1 ? "line" : "lines"}:{" "}
                      {forYou.problems.map((problem) => problem.line).join(", ")}. The other cards
                      still show.
                    </p>
                    {forYou.problems.map((problem) => (
                      <p key={problem.line} className="text-[11px] break-words text-red-300/80">
                        Line {problem.line}: {problem.message}
                      </p>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </MainTabs>
          {menu !== null && (
            <ContextMenu
              at={menu.at}
              label={menu.label}
              items={menu.items}
              // A pick that opens a second menu must not be closed by the first one's blur.
              onClose={() => setMenu((open) => (open === menu ? null : open))}
            />
          )}
          {editing !== null && (
            <CallEditor
              call={editing}
              onSave={(call) => editSavedCall(registry, project, folderOf(call.id), call)}
              onClose={() => setEditing(null)}
            />
          )}
          {chatSlot !== null &&
            createPortal(<OrchestratorPanel project={project} listed={listed} />, chatSlot)}
          {ticketSlot !== null &&
            createPortal(
              <TicketPanel environmentId={project.environmentId} model={fullModel} />,
              ticketSlot,
            )}
        </div>
      </PrProvider>
    </ArtifactsProvider>
  );
}
