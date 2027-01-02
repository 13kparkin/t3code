import {
  agentsKey,
  forYouHeight,
  hiddenFilters,
  isBuiltInLane,
  LANE_GAP,
  laneCount,
  LANE_HEAD,
  LANE_PAD,
  laneTags,
  LANE_WIDTH,
  layoutBoard,
  newLanesOf,
  ORCHESTRATOR_BOX,
  sectionFilterId,
} from "@agent-board/app/board/layout";
import { supervisorStopNote } from "@agent-board/app/board/ticketStatus";
import { classifyArtifact, KIND_LABEL } from "@agent-board/app/domain/artifact";
import {
  CARD_STATE,
  cardKindLabel,
  cardTitle,
  type ForYouCard,
} from "@agent-board/app/domain/forYou";
import {
  isReviewTemplateOff,
  pickTemplate,
  REVIEW_TEMPLATE_OFF,
  REVIEW_TEMPLATE_OFF_LABEL,
  reviewTemplateLabel,
  SHIPPED_TEMPLATES,
  SYSTEM_TEMPLATE,
} from "@agent-board/app/domain/reviewTemplate";
import { TICKET_STAGES } from "@agent-board/app/domain/ticket";
import { waitingOn } from "@agent-board/app/domain/ticketOverlay";
import { resolveAgentModelTag } from "@agent-board/app/providers/modelTag";
import { RUN_STATE_LABEL, type ThreadAgentView } from "@agent-board/app/state/boardModel";
import { agentRowCounts } from "@agent-board/app/state/cardStates";
import { toneStyle } from "@agent-board/app/theme/tokens";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { useCallback, useContext, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "../AppText";
import { engineProvidersAtom } from "../connection/engine";
import { CardSheet } from "../foryou/CardSheet";
import { useForYouViews } from "../foryou/useForYouViews";
import { clearRoute, useRoutedId } from "../notifications/routing";
import { saveBoardReviewTemplate } from "../settings/roles/writeRoles";
import { styles } from "../styles";
import type { ShownBoard } from "./BoardFrame";
import { canvasFlipsAtom } from "./canvasFilters";
import { CanvasLane } from "./CanvasLane";
import { CanvasOrchestratorCard } from "./CanvasOrchestratorCard";
import { CanvasSection } from "./CanvasSection";
import { boardEntriesAtom, projectReviewTemplatesAtom } from "./files";
import { offerArchive } from "./archiveCard";
import { PanZoom } from "./PanZoom";
import { RunningTicket } from "./RunningTicket";
import { StoreSizeBanner } from "./StoreSizeBanner";
import {
  findSupervisorTicketForThread,
  mergePhoneStopped,
  phoneSessionStoppedAtom,
  phoneStopResultByTicketAtom,
  phoneStopResultKey,
  stopSupervisorOnPhone,
} from "./supervisorActions";
import { ThreadActivity } from "./ThreadActivity";
import { TicketSheet } from "./TicketSheet";
import { useBoardModel } from "./useBoardModel";

const SECTION_TOP = ORCHESTRATOR_BOX.y;
const SECTION_HEIGHT = 240;
const SECTION_LEFT = ORCHESTRATOR_BOX.x + ORCHESTRATOR_BOX.width + LANE_GAP;

/** The desktop board's canvas on a wide screen, laid out by the desktop's own `layoutBoard`. */
export function BoardCanvas({ choice }: { choice: ShownBoard }) {
  const registry = useContext(RegistryContext);
  const { board } = choice.listed;
  const {
    files,
    tickets,
    additions,
    stages: stageOf,
    split,
    builders,
    supervisors,
    cloud,
    now,
  } = useBoardModel(choice);
  const customLanes = useMemo(() => newLanesOf(additions), [additions]);
  const sessionStopped = useAtomValue(phoneSessionStoppedAtom);
  const stopResults = useAtomValue(phoneStopResultByTicketAtom);
  const userStopped = useMemo(
    () => mergePhoneStopped(board, sessionStopped, choice.key),
    [board, sessionStopped, choice.key],
  );
  const { views, target } = useForYouViews(choice);
  const flips = useAtomValue(canvasFlipsAtom(choice.key));
  const entries = useAtomValue(boardEntriesAtom(choice.key));
  const customTemplates = useAtomValue(projectReviewTemplatesAtom(choice.project.workspaceRoot));
  const providers = useAtomValue(engineProvidersAtom);
  const [ticketKey, setTicketKey] = useState<string | null>(null);
  const [agent, setAgent] = useState<ThreadAgentView | null>(null);
  const [stopError, setStopError] = useState<string | null>(null);
  const [card, setCard] = useState<ForYouCard | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [savingReview, setSavingReview] = useState(false);
  const [orchestratorHeight, setOrchestratorHeight] = useState(0);
  const onOrchestratorHeight = useCallback((height: number) => {
    const next = Math.ceil(height);
    setOrchestratorHeight((prev) => (prev === next ? prev : next));
  }, []);
  const routedTicket = useRoutedId(choice, "ticket");
  const routedAgent = useRoutedId(choice, "agent");
  const hidden = useMemo(
    () => hiddenFilters(new Set(flips.split(",")), customLanes),
    [flips, customLanes],
  );
  const sections = useMemo(
    () =>
      [
        !hidden.has(sectionFilterId("artifacts")) && "artifacts",
        !hidden.has(sectionFilterId("archived")) && "archived",
        !hidden.has(sectionFilterId("review")) && "review",
      ].filter((id) => id !== false),
    [hidden],
  );
  const topRowHeight = Math.max(orchestratorHeight, sections.length > 0 ? SECTION_HEIGHT : 0);
  const shownViews = useMemo(() => views.filter((view) => view.state !== "resolved"), [views]);
  const layout = useMemo(
    () =>
      split === null
        ? null
        : layoutBoard(
            split.model,
            {},
            forYouHeight(views),
            hidden,
            customLanes,
            topRowHeight,
            agentRowCounts(split),
            now,
          ),
    [split, views, hidden, customLanes, topRowHeight, now],
  );
  if (files === null || split === null || layout === null) {
    return <AppText style={styles.body}>Reading the board</AppText>;
  }
  const toggle = (id: string) => {
    const next = new Set(flips.split(",").filter((entry) => entry !== ""));
    if (!next.delete(id)) next.add(id);
    registry.set(canvasFlipsAtom(choice.key), [...next].join(","));
  };
  const ticketViews = new Map(
    TICKET_STAGES.flatMap((stage) => split.model.lanes[stage]).map((view) => [
      view.ticket.key,
      view,
    ]),
  );
  const rows = agentRowCounts(split);
  const tags = laneTags(split.model, shownViews.length, rows, customLanes, now);
  const openTicket =
    (routedTicket === null ? undefined : ticketViews.get(routedTicket)) ??
    (ticketKey === null ? undefined : ticketViews.get(ticketKey));
  const shownAgent = routedAgent === null ? agent : { threadId: routedAgent, title: undefined };
  const shownSup =
    shownAgent === null
      ? null
      : findSupervisorTicketForThread(split.model.lanes, shownAgent.threadId);
  const shownSupLive =
    shownSup !== null &&
    (shownSup.supervisor.runState === "working" || shownSup.supervisor.runState === "waiting");
  const shownStopNote =
    shownSup === null
      ? null
      : supervisorStopNote(
          stopResults.get(phoneStopResultKey(choice.key, shownSup.view.ticket.key)),
        );
  const openCard = views.find((view) => view.card.id === card?.id) ?? null;
  // Sections sit right of the orchestrator card, outside `layout.content`, so Fit has to reach them too.
  const sectionsRight = SECTION_LEFT + sections.length * (LANE_WIDTH + LANE_GAP) - LANE_GAP;
  const content = {
    ...layout.content,
    width: Math.max(layout.content.width, sectionsRight - layout.content.x),
  };
  const artifactNames = (entries ?? []).flatMap((entry) => {
    const name = entry.path.slice(entry.path.lastIndexOf("/") + 1);
    if (entry.kind === "directory") return [{ name, hint: "Folder" }];
    const artifact = classifyArtifact(name);
    return artifact === null ? [] : [{ name, hint: KIND_LABEL[artifact.kind] }];
  });

  return (
    <>
      <StoreSizeBanner files={files} />
      <View style={styles.canvasRow}>
        <PanZoom viewKey={choice.key} content={content}>
          <CanvasOrchestratorCard
            choice={choice}
            builders={builders}
            supervisors={supervisors}
            cloud={cloud}
            name={board.name}
            started={board.orchestratorThreadId !== null}
            tags={tags}
            hidden={hidden}
            onToggle={toggle}
            onHeight={onOrchestratorHeight}
          />
          {sections.map((id, index) => {
            const place = {
              left: SECTION_LEFT + index * (LANE_WIDTH + LANE_GAP),
              top: SECTION_TOP,
              width: LANE_WIDTH,
              height: SECTION_HEIGHT,
            };
            if (id === "artifacts") {
              return (
                <CanvasSection
                  key={id}
                  title="Artifacts"
                  note={String(artifactNames.length)}
                  {...place}
                >
                  {artifactNames.map(({ name, hint }) => (
                    <View key={name} style={styles.tile}>
                      <AppText style={[styles.small, styles.fill]} numberOfLines={1}>
                        {name}
                      </AppText>
                      <AppText style={[styles.tag, styles.muted]}>{hint}</AppText>
                    </View>
                  ))}
                </CanvasSection>
              );
            }
            if (id === "archived") {
              return (
                <CanvasSection
                  key={id}
                  title="Archived"
                  note={String(split.archived.length)}
                  {...place}
                >
                  {split.archived.length === 0 ? (
                    <AppText style={[styles.small, styles.faint]}>Nothing is archived.</AppText>
                  ) : (
                    split.archived.map((entry) => (
                      <View key={entry.key} style={styles.tile}>
                        <AppText style={[styles.small, styles.fill]} numberOfLines={1}>
                          {entry.label}
                        </AppText>
                      </View>
                    ))
                  )}
                </CanvasSection>
              );
            }
            const off = isReviewTemplateOff(board.reviewTemplate);
            const picked = pickTemplate(board.reviewTemplate, customTemplates);
            const reviewNote = reviewTemplateLabel(board.reviewTemplate, customTemplates);
            const selectReview = (nextName: string | undefined) => {
              if (savingReview) return;
              setSavingReview(true);
              setReviewError(null);
              void saveBoardReviewTemplate(
                registry,
                { project: choice.project, folder: choice.listed.folder },
                nextName,
                customTemplates,
              ).then((failure) => {
                setReviewError(failure);
                setSavingReview(false);
              });
            };
            return (
              <CanvasSection key={id} title="Review" note={reviewNote} {...place}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: off }}
                  disabled={savingReview}
                  onPress={() => selectReview(REVIEW_TEMPLATE_OFF)}
                  style={styles.tile}
                >
                  <AppText style={[styles.small, styles.fill]} numberOfLines={1}>
                    {REVIEW_TEMPLATE_OFF_LABEL}
                  </AppText>
                  <AppText style={[styles.tag, styles.muted]}>
                    {off ? "Current" : "Turn off"}
                  </AppText>
                </Pressable>
                {[...SHIPPED_TEMPLATES, ...customTemplates].map((template) => {
                  const current = picked !== null && template.name === picked.name;
                  return (
                    <Pressable
                      key={template.name}
                      accessibilityRole="button"
                      accessibilityState={{ selected: current }}
                      disabled={savingReview}
                      onPress={() =>
                        selectReview(template === SYSTEM_TEMPLATE ? undefined : template.name)
                      }
                      style={styles.tile}
                    >
                      <AppText style={[styles.small, styles.fill]} numberOfLines={1}>
                        {template.name}
                      </AppText>
                      <AppText style={[styles.tag, styles.muted]}>
                        {current ? "Current" : "Use"}
                      </AppText>
                    </Pressable>
                  );
                })}
                {reviewError !== null && (
                  <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
                    {reviewError}
                  </AppText>
                )}
              </CanvasSection>
            );
          })}
          {layout.lanes.map((lane) => {
            const stage = lane.id;
            if (stage === "for_you") {
              return (
                <CanvasLane key={lane.id} lane={lane} count={shownViews.length}>
                  <View style={styles.laneCards}>
                    {shownViews.length === 0 && (
                      <AppText style={[styles.small, styles.faint]}>Nothing needs you</AppText>
                    )}
                    {shownViews.map((view) => (
                      <Pressable
                        key={view.card.id}
                        accessibilityRole="button"
                        onPress={() => setCard(view.card)}
                        style={styles.frameCard}
                      >
                        <View style={styles.cardRow}>
                          <AppText style={[styles.tag, styles.muted, styles.bold]}>
                            {cardKindLabel(view.card)}
                          </AppText>
                          <View style={styles.fill} />
                          <AppText style={[styles.tag, toneStyle(CARD_STATE[view.state].chip)]}>
                            {CARD_STATE[view.state].label}
                          </AppText>
                        </View>
                        <AppText style={[styles.bold, styles.cardTitle]} numberOfLines={2}>
                          {cardTitle(view.card)}
                        </AppText>
                      </Pressable>
                    ))}
                  </View>
                </CanvasLane>
              );
            }
            return (
              <CanvasLane
                key={lane.id}
                lane={lane}
                count={laneCount(lane, ticketViews, shownViews.length, rows)}
              >
                <View
                  style={{
                    height: Math.max(
                      0,
                      ...lane.frames.map((frame) => frame.y + frame.height - lane.y - LANE_HEAD),
                    ),
                  }}
                >
                  {lane.frames.map((frame) => {
                    const place = {
                      position: "absolute" as const,
                      left: LANE_PAD,
                      top: frame.y - lane.y - LANE_HEAD,
                      width: frame.width,
                      height: frame.height,
                    };
                    const view = ticketViews.get(frame.key);
                    if (view !== undefined) {
                      return (
                        <Pressable
                          key={frame.key}
                          accessibilityRole="button"
                          accessibilityLabel={`${view.ticket.key} ${view.ticket.title}`}
                          onPress={() => setTicketKey(view.ticket.key)}
                          onLongPress={() =>
                            offerArchive(registry, choice, view.ticket.key, view.ticket.key)
                          }
                          style={[styles.frameCard, place]}
                        >
                          <RunningTicket
                            view={view}
                            waiting={waitingOn(view.ticket, stageOf).join(", ")}
                            stoppedSupervisors={userStopped}
                            now={now}
                          />
                        </Pressable>
                      );
                    }
                    if (!isBuiltInLane(stage) || frame.key !== agentsKey(stage)) return null;
                    return (
                      <View key={frame.key} style={[styles.frameCard, place]}>
                        {split.agents[stage].map((entry) => {
                          const tag = resolveAgentModelTag({
                            model: entry.model,
                            driver: entry.driver,
                            providers,
                          });
                          return (
                            <Pressable
                              key={entry.threadId}
                              accessibilityRole="button"
                              onPress={() => setAgent(entry)}
                              onLongPress={() =>
                                offerArchive(registry, choice, entry.threadId, entry.title)
                              }
                              style={styles.cardRow}
                            >
                              <AppText style={[styles.small, styles.fill]} numberOfLines={1}>
                                {entry.title}
                              </AppText>
                              {tag !== null && (
                                <AppText
                                  style={[styles.tag, styles.muted, styles.shrink]}
                                  numberOfLines={1}
                                >
                                  {tag.short}
                                </AppText>
                              )}
                              <AppText style={[styles.cardStatus, styles.noShrink]}>
                                {RUN_STATE_LABEL[entry.runState]}
                              </AppText>
                            </Pressable>
                          );
                        })}
                      </View>
                    );
                  })}
                </View>
              </CanvasLane>
            );
          })}
        </PanZoom>
        {openTicket !== undefined && (
          <TicketSheet
            presentation="panel"
            choice={choice}
            ticket={openTicket.ticket}
            tickets={tickets}
            decisions={files.decisions ?? null}
            agents={openTicket.agents}
            supervisor={openTicket.supervisor}
            now={now}
            environmentId={choice.project.environmentId}
            reviewEnabled={!isReviewTemplateOff(board.reviewTemplate)}
            onClose={() => {
              setTicketKey(null);
              clearRoute(registry);
            }}
          />
        )}
        {shownAgent !== null && (
          <ThreadActivity
            environmentId={choice.project.environmentId}
            threadId={ThreadId.make(shownAgent.threadId)}
            title={shownAgent.title}
            onStopSupervisor={
              shownSup !== null && shownSupLive
                ? async () => {
                    setStopError(null);
                    const outcome = await stopSupervisorOnPhone(registry, {
                      choice,
                      ticketKey: shownSup.view.ticket.key,
                      supervisor: shownSup.supervisor,
                      agents: shownSup.view.agents,
                    });
                    setStopError(outcome.stopSaveError ?? outcome.noticeError);
                  }
                : undefined
            }
            stopBanner={shownSup !== null ? (stopError ?? shownStopNote) : null}
            onClose={() => {
              setAgent(null);
              setStopError(null);
              clearRoute(registry);
            }}
          />
        )}
        {card !== null && openCard !== null && (
          <CardSheet view={openCard} shown={card} target={target} onClose={() => setCard(null)} />
        )}
      </View>
    </>
  );
}
