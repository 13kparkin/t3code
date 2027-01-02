import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  type MouseEvent,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { ArtifactsProvider } from "../artifacts/ArtifactsContext";
import { CallCards } from "../calls/CallCards";
import { CallEditor } from "../calls/CallEditor";
import { useBoardArtifacts } from "../artifacts/useBoardArtifacts";
import {
  chatSlotAtom,
  chooseTicket,
  type TicketChoice,
  ticketChoiceAtom,
  ticketSlotAtom,
} from "../browser/panel";
import { sendToChatError, sendToComposer } from "../chat/cardAttachment";
import { OrchestratorPanel } from "../chat/OrchestratorPanel";
import { MainTabs } from "../files/MainTabs";
import type { CallEvent, CardState, FreeAgent } from "../domain/board";
import { mergeTicketKey } from "../domain/readiness";
import { isReviewTemplateOff } from "../domain/reviewTemplate";
import { projectReviewTemplatesSyncAtom, useQualityGates } from "../state/reviews";
import { applyThreadShown, threadKey, threadShownAtom } from "../chat/chatThread";
import { fileBoxesAtom, filterFlipsAtom, frameOrderAtom } from "./boardUi";
import { useThreadFamily } from "../state/family";
import { clockAtom, PrProvider } from "../state/prStatus";
import { focusedCardAtom, useBoardForYou } from "../foryou/forYouAtoms";
import { addDocs } from "../chat/attachmentUploads";
import { countBuilders, countCloud } from "../state/boardModel";
import { FreeAgents } from "./FreeAgents";
import { useBoardView } from "../state/boardView";
import { StoreBanners } from "./StoreBanners";
import { defaultOrchestratorAtom } from "../state/defaultOrchestrator";
import { issuePullAtom } from "../issues/issuePull";
import { keptWorktreesAtom } from "../worktrees/mergeCleanupAtoms";
import type { ValidBoard } from "../store/boardFiles";
import { openAgentPanel } from "./agentPanel";
import { recordMenu, recorderAtom, splitHere } from "../calls/callAtoms";
import { callMenuItems } from "../calls/moveMenu";
import { useBoardCalls } from "../calls/useProjectCalls";
import { editSavedCall, moveFreeAgent, setCardState, startFreeAgent } from "../state/boardCards";
import {
  agentRowCounts,
  type ArchivedCard,
  archivedBesideLanes,
  splitCards,
} from "../state/cardStates";
import { ContextMenu } from "../ui/ContextMenu";
import { useStableHandler } from "../ui/useStableHandler";
import type { PopMenuItem } from "../ui/MenuList";
import { FREE_CARD } from "./FreeAgentCard";
import { AgentPanel } from "./AgentPanel";
import { cardMenuItems } from "./cardMenu";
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
  laneTags,
  layoutBoard,
  newLanesOf,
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
    oversize,
  } = useBoardView(project, listed);
  const cardStates = board.cardStates ?? NO_STATES;
  const savedBoxes = useAtomValue(fileBoxesAtom)[board.id] ?? NO_BOXES;
  const pins = useMemo(() => pinnedPaths(savedBoxes), [savedBoxes]);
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
  const callSplit = useMemo(
    () =>
      splitHere(
        calls.filter((call) => callStates[call.id] !== "archived"),
        now,
        recorder,
      ),
    [calls, callStates, now, recorder],
  );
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
  const record = useStableHandler(recordItems.main.onSelect);
  const recordMore = useStableHandler((event: MouseEvent) =>
    setMenu({
      at: { x: event.clientX, y: event.clientY },
      label: "Record",
      items: recordItems.more,
    }),
  );
  const openCardMenu = useStableHandler(
    (event: MouseEvent, key: string, label: string, ticket: boolean) => {
      event.preventDefault();
      event.stopPropagation();
      setMenu({
        at: { x: event.clientX, y: event.clientY },
        label: `${label} actions`,
        items: cardMenuItems({
          key,
          ticket,
          model: fullModel,
          cards,
          saveCard,
          send: (file) => {
            setCardError(null);
            setSendFailed(!sendToComposer(file));
          },
        }),
      });
    },
  );
  const openCallMenu = useStableHandler((event: MouseEvent, call: CallEvent) => {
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
  });
  const unarchive = useStableHandler((card: ArchivedCard) =>
    saveCard(card.key, card.restoreTo ?? null),
  );
  const choose = useStableHandler((next: TicketChoice) => chooseTicket(registry, next));
  const openAgent = useStableHandler((agentId: string, ticketKey: string | null) => {
    registry.set(ticketChoiceAtom, { agentId, ticketKey });
    openAgentPanel(registry, agentId);
  });
  const moveAgent = useStableHandler(
    (agent: FreeAgent) => void moveFreeAgent(registry, project, listed, agent).then(setCardError),
  );
  const openAgentMenu = useStableHandler((event: MouseEvent, threadId: string) =>
    openCardMenu(event, threadId, "Agent", false),
  );
  const archived = useMemo(
    () => [...cards.archived, ...archivedBesideLanes(calls, callStates), ...notes.hidden],
    [cards.archived, calls, callStates, notes.hidden],
  );
  useAtomValue(issuePullAtom(`${project.id}/${listed.folder}`));
  const order = useAtomValue(frameOrderAtom)[board.id] ?? NO_ORDER;
  const forYou = useBoardForYou(project, listed);
  const artifacts = useBoardArtifacts(project, listed, fullModel);
  const flips = useAtomValue(filterFlipsAtom(board.id));
  const customLanes = useMemo(() => newLanesOf(additions), [additions]);
  const hidden = useMemo(
    () => hiddenFilters(new Set(flips.split(",")), customLanes),
    [flips, customLanes],
  );
  const agentRows = useMemo(() => agentRowCounts(cards), [cards]);
  const tags = useMemo(
    () => laneTags(model, forYou.open, agentRows, customLanes, now),
    [model, forYou.open, agentRows, customLanes, now],
  );
  const cloud = useMemo(() => countCloud(fullModel, now), [fullModel, now]);
  const [topRowHeight, setTopRowHeight] = useState(0);
  const topRowRef = useCallback((element: HTMLDivElement | null) => {
    if (element === null) return;
    const measure = (h: number) => setTopRowHeight((p) => (p === Math.ceil(h) ? p : Math.ceil(h)));
    measure(element.offsetHeight);
    const observer = new ResizeObserver(([e]) =>
      measure(e?.borderBoxSize?.[0]?.blockSize ?? element.offsetHeight),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const layout = useMemo(() => {
    const laid = layoutBoard(
      model,
      order,
      forYouHeight(forYou.views),
      hidden,
      draggedNotes(additions, savedBoxes),
      topRowHeight,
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
    topRowHeight,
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
  useAtomValue(projectReviewTemplatesSyncAtom(project.id));
  const checks = useQualityGates(board.reviewTemplate);
  const reviewEnabled = !isReviewTemplateOff(board.reviewTemplate);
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
      reviewEnabled,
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
    reviewEnabled,
    checks,
  ]);
  const chatSlot = useAtomValue(chatSlotAtom);
  const ticketSlot = useAtomValue(ticketSlotAtom);
  const focused = useAtomValue(focusedCardAtom);
  const focusedId =
    focused?.boardId === board.id && forYou.views.some((view) => view.card.id === focused.cardId)
      ? focused.cardId
      : null;
  const placeFree = useCallback(
    (at: { x: number; y: number }) => besideLanes(at, FREE_CARD, layout),
    [layout],
  );
  const cardStats = useMemo(() => ({ ...stats, forYouOpen: forYou.open }), [stats, forYou.open]);
  const forYouLane = useMemo(
    () => <ForYouLane project={project} listed={listed} forYou={forYou} focusedId={focusedId} />,
    [project, listed, forYou, focusedId],
  );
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
                ref={topRowRef}
                className="absolute flex items-start"
                style={{ left: ORCHESTRATOR_BOX.x, top: ORCHESTRATOR_BOX.y, gap: LANE_GAP }}
              >
                <div className="flex" style={{ gap: LANE_GAP }}>
                  <OrchestratorCard
                    project={project}
                    listed={listed}
                    stats={cardStats}
                    builders={builders}
                    cloud={cloud}
                    hidden={hidden}
                    docs={docs}
                    tags={tags}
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
                    onRecord={record}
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
                  onUnarchive={unarchive}
                />
              </div>
              <Lanes
                layout={layout}
                model={model}
                boardId={board.id}
                forYouOpen={forYou.open}
                queued={builders >= stats.builderCap}
                forYouLane={forYouLane}
                onChoose={choose}
                onOpenAgent={openAgent}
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
                place={placeFree}
                onMove={moveAgent}
                onMenu={openAgentMenu}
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
              <StoreBanners issue={issue} forYouProblems={forYou.problems} oversize={oversize} />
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
