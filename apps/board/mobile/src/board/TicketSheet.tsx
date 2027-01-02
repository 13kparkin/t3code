import { glanceLines } from "@agent-board/app/domain/glance";
import { evaluateReadiness } from "@agent-board/app/domain/readiness";
import { groupAgents } from "@agent-board/app/board/activeAgent";
import {
  supervisorStepLine,
  supervisorStopNote,
  ticketStuckReason,
} from "@agent-board/app/board/ticketStatus";
import { ago } from "@agent-board/app/domain/ago";
import { cloudRunDriver, cloudRunLink, cloudStatus } from "@agent-board/app/domain/cloudRun";
import { STAGE_LABEL, type Ticket } from "@agent-board/app/domain/ticket";
import {
  type AgentView,
  RUN_STATE_LABEL,
  type ThreadAgentView,
  type TicketView,
} from "@agent-board/app/state/boardModel";
import { resolveAgentModelTag } from "@agent-board/app/providers/modelTag";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useContext, useMemo, useState } from "react";
import { Linking, Modal, Pressable, ScrollView, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../AppText";
import { ChatMarkdown } from "../chat/ChatMarkdown";
import { engineProvidersAtom } from "../connection/engine";
import { useOnScreen } from "../notifications/routing";
import { styles } from "../styles";
import type { ShownBoard } from "./BoardFrame";
import { ProviderGlyph } from "./ProviderGlyph";
import {
  mergePhoneStopped,
  phoneSessionStoppedAtom,
  phoneStopResultByTicketAtom,
  phoneStopResultKey,
  resumeSupervisorOnPhone,
  stopSupervisorOnPhone,
} from "./supervisorActions";
import { ThreadActivity } from "./ThreadActivity";

function fileReadiness(ticket: Ticket, tickets: ReadonlyArray<Ticket>, reviewEnabled: boolean) {
  return evaluateReadiness({
    ticket,
    tickets,
    evidence: null,
    live: null,
    ciLocal: undefined,
    smoke: undefined,
    reviewEnabled,
    mergeOrderNote: null,
    reviewRoles: new Set(
      (ticket.verdicts ?? []).map((verdict) => verdict.role).filter((role) => role !== "verify"),
    ),
    now: Date.now(),
  }).filter((condition) => !condition.checking && condition.key !== "ci_green");
}

export function TicketSheet({
  choice,
  ticket,
  tickets,
  decisions,
  agents,
  supervisor,
  environmentId,
  now,
  reviewEnabled = true,
  presentation = "sheet",
  onClose,
}: {
  choice: ShownBoard;
  ticket: Ticket;
  tickets: ReadonlyArray<Ticket>;
  decisions: string | null;
  agents: ReadonlyArray<AgentView>;
  supervisor?: TicketView["supervisor"];
  environmentId: EnvironmentId;
  now: number;
  reviewEnabled?: boolean;
  /** A page sheet over the screen, or the right panel beside the wide canvas, like the desktop's Ticket tab. */
  presentation?: "sheet" | "panel";
  onClose: () => void;
}) {
  const registry = useContext(RegistryContext);
  const providers = useAtomValue(engineProvidersAtom);
  const orchestratorThreadId = choice.listed.board.orchestratorThreadId;
  const sessionStopped = useAtomValue(phoneSessionStoppedAtom);
  const userStopped = useMemo(
    () => mergePhoneStopped(choice.listed.board, sessionStopped, choice.key),
    [choice.listed.board, sessionStopped, choice.key],
  );
  const stopResult = useAtomValue(phoneStopResultByTicketAtom).get(
    phoneStopResultKey(choice.key, ticket.key),
  );
  const [agent, setAgent] = useState<ThreadAgentView | null>(null);
  const [agentsOpen, setAgentsOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // Keyed by ticket, because the wide canvas keeps this panel when the user picks another ticket.
  const [shownFor, setShownFor] = useState<string | null>(null);
  const { supervisor: supAgent, builder, running, rest } = groupAgents(agents);
  const top = supAgent ?? builder;
  const showRest = shownFor === ticket.key || rest.some((entry) => entry.id === agent?.id);
  const under = [...running, ...(showRest ? rest : [])];
  const supStatus = supervisor?.status ?? null;
  const supUnreadable = supervisor?.unreadable ?? null;
  const supLive =
    supAgent !== null && (supAgent.runState === "working" || supAgent.runState === "waiting");
  const stuckReason = ticketStuckReason(
    { ticket, agents, ...(supervisor === undefined ? {} : { supervisor }) },
    userStopped,
    now,
  );
  const stopNote = supervisorStopNote(stopResult);

  const handleStopSupervisor = async () => {
    if (supAgent === null) return;
    setBusy(true);
    setActionError(null);
    const outcome = await stopSupervisorOnPhone(registry, {
      choice,
      ticketKey: ticket.key,
      supervisor: supAgent,
      agents,
    });
    const err = outcome.stopSaveError ?? outcome.noticeError;
    if (err !== null) setActionError(err);
    setBusy(false);
  };

  const handleResumeSupervisor = async () => {
    if (supAgent === null || stuckReason === null) return;
    setBusy(true);
    setActionError(null);
    const err = await resumeSupervisorOnPhone(registry, {
      environmentId,
      boardKey: choice.key,
      orchestratorThreadId,
      ticketKey: ticket.key,
      threadId: supAgent.threadId,
      reason: stuckReason,
    });
    if (err !== null) setActionError(err);
    setBusy(false);
  };
  const card = (entry: AgentView) => {
    const tag = resolveAgentModelTag({ model: entry.model, driver: entry.driver, providers });
    if (entry.source === "thread") {
      return (
        <Pressable
          key={entry.id}
          accessibilityRole="button"
          onPress={() => setAgent(entry)}
          style={styles.card}
        >
          <View style={styles.cardRow}>
            <ProviderGlyph driver={entry.driver} />
            <AppText style={[styles.cardTitle, styles.fill]} numberOfLines={1}>
              {entry.title}
            </AppText>
          </View>
          <View style={styles.cardRow}>
            <AppText
              style={[
                styles.small,
                styles.noShrink,
                entry.runState === "working" ? styles.working : styles.muted,
              ]}
            >
              {entry.role} · {RUN_STATE_LABEL[entry.runState]}
            </AppText>
            {tag !== null && (
              <AppText style={[styles.tag, styles.muted, styles.shrink]} numberOfLines={1}>
                {tag.short}
              </AppText>
            )}
          </View>
        </Pressable>
      );
    }
    const { run } = entry;
    const status = cloudStatus(run, now, entry.orchestratorDown);
    const driver = cloudRunDriver(run);
    const driverLabel = driver === "antigravity" ? "Antigravity" : "Claude";
    const link = cloudRunLink(run);
    const conversation = "conversation" in run ? run.conversation : undefined;
    const checkIn = run.checkIns?.at(-1);
    return (
      <View key={entry.id} style={styles.card}>
        <View style={styles.cardRow}>
          <ProviderGlyph driver={driver} />
          <AppText style={[styles.cardTitle, styles.fill]} numberOfLines={1}>
            {entry.title} · {driverLabel} Cloud
          </AppText>
        </View>
        <View style={styles.cardRow}>
          <AppText
            style={[
              styles.small,
              styles.fill,
              status.unknown
                ? styles.warn
                : run.state === "running"
                  ? styles.working
                  : styles.muted,
            ]}
            numberOfLines={1}
          >
            {status.word} · {status.line}
          </AppText>
          {tag !== null && (
            <AppText style={[styles.tag, styles.muted, styles.shrink]} numberOfLines={1}>
              {tag.short}
            </AppText>
          )}
        </View>
        {driver === "antigravity" && conversation !== undefined && (
          <AppText style={[styles.small, styles.faint]} numberOfLines={1}>
            Conversation {conversation}
          </AppText>
        )}
        {checkIn !== undefined && (
          <AppText style={[styles.small, styles.muted]}>
            Check-in {ago(checkIn.at, now)} · {checkIn.note}
          </AppText>
        )}
        {link !== null && (
          <Pressable
            accessibilityRole="link"
            onPress={() => void Linking.openURL(link.url).catch(() => undefined)}
          >
            <AppText style={[styles.small, styles.link]}>{link.label}</AppText>
          </Pressable>
        )}
      </View>
    );
  };
  useOnScreen("ticket", ticket.key);
  const pr = ticket.pr == null ? null : String(ticket.pr).trim();
  const body = (
    <>
      <View style={[styles.header, styles.sheetTop]}>
        <AppText style={[styles.headerText, styles.muted]}>
          {ticket.key} · {STAGE_LABEL[ticket.stage]}
        </AppText>
        <Pressable accessibilityRole="button" onPress={onClose}>
          <AppText style={styles.link}>Close</AppText>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={[styles.body, styles.readable]}>
        <AppText style={styles.title}>{ticket.title}</AppText>
        {glanceLines({ ticket, tickets, size: null, smoke: null, decisions }).map((line) => (
          <AppText key={line.label} style={styles.small}>
            <AppText style={styles.muted}>{line.label}: </AppText>
            {line.text}
          </AppText>
        ))}
        {(
          [
            ["Summary", ticket.summary],
            ["Description", ticket.description],
            ["Why", ticket.why],
          ] as const
        ).map(([label, text]) =>
          text?.trim() ? (
            <View key={label}>
              <AppText style={styles.bold}>{label}</AppText>
              <ChatMarkdown text={text} trust="file" />
            </View>
          ) : null,
        )}
        <View>
          <AppText style={styles.bold}>Readiness</AppText>
          {fileReadiness(ticket, tickets, reviewEnabled).map((condition) => (
            <AppText key={condition.key} style={condition.met ? undefined : styles.error}>
              {condition.met ? "✓" : "✗"} {condition.label}
              {condition.missing === null ? "" : `. ${condition.missing}`}
            </AppText>
          ))}
          <AppText style={[styles.small, styles.muted]}>
            CI and evidence checks show on the desktop.
          </AppText>
        </View>
        {agents.length > 0 && (
          <View>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: agentsOpen }}
              onPress={() => setAgentsOpen(!agentsOpen)}
            >
              <AppText style={styles.bold}>
                {agentsOpen ? "▾" : "▸"} Agents ({agents.length})
              </AppText>
            </Pressable>
            {agentsOpen && (
              <>
                {top !== null && card(top)}
                {supAgent !== null && (
                  <View style={styles.card}>
                    <View style={styles.cardRow}>
                      <AppText style={[styles.small, styles.muted, styles.fill]} numberOfLines={1}>
                        {supStatus !== null ? supervisorStepLine(supStatus) : "Supervisor active"}
                      </AppText>
                      {stuckReason !== null && (
                        <>
                          <AppText style={[styles.tag, styles.warn]}>Stuck</AppText>
                          <Pressable
                            accessibilityRole="button"
                            disabled={busy}
                            onPress={() => void handleResumeSupervisor()}
                          >
                            <AppText style={[styles.small, styles.link]}>Resume</AppText>
                          </Pressable>
                        </>
                      )}
                      {supLive && (
                        <Pressable
                          accessibilityRole="button"
                          disabled={busy}
                          onPress={() => void handleStopSupervisor()}
                        >
                          <AppText style={[styles.small, styles.error, styles.bold]}>Stop</AppText>
                        </Pressable>
                      )}
                    </View>
                    {stuckReason !== null && (
                      <AppText style={[styles.small, styles.warn]}>{stuckReason}</AppText>
                    )}
                    {supStatus?.phase === "blocked" && supStatus.blocker !== undefined && (
                      <AppText style={[styles.small, styles.error]}>
                        Blocked: {supStatus.blocker}
                      </AppText>
                    )}
                    {supUnreadable !== null && (
                      <AppText style={[styles.small, styles.faint]}>
                        Status file unreadable: {supUnreadable}
                      </AppText>
                    )}
                    {stopNote !== null && (
                      <AppText style={[styles.small, styles.warn]}>{stopNote}</AppText>
                    )}
                    {actionError !== null && (
                      <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
                        {actionError}
                      </AppText>
                    )}
                  </View>
                )}
                {under.length > 0 && (
                  <View style={top === null ? undefined : styles.subAgents}>{under.map(card)}</View>
                )}
                {rest.length > 0 && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setShownFor(showRest ? null : ticket.key)}
                  >
                    <AppText style={[styles.small, styles.link]}>
                      {showRest ? "Show fewer" : `Show ${rest.length} more`}
                    </AppText>
                  </Pressable>
                )}
              </>
            )}
          </View>
        )}
        {pr !== null && (
          <View>
            <AppText style={styles.bold}>Pull request</AppText>
            {/^https?:\/\//.test(pr) ? (
              <Pressable
                accessibilityRole="link"
                onPress={() => void Linking.openURL(pr).catch(() => undefined)}
              >
                <AppText style={styles.link}>{pr}</AppText>
              </Pressable>
            ) : (
              <AppText>#{pr.replace(/^#/, "")}</AppText>
            )}
          </View>
        )}
      </ScrollView>
      {agent !== null && (
        <ThreadActivity
          environmentId={environmentId}
          threadId={ThreadId.make(agent.threadId)}
          title={agent.title}
          onStopSupervisor={
            supAgent !== null && agent.id === supAgent.id && supLive
              ? handleStopSupervisor
              : undefined
          }
          stopBanner={
            supAgent !== null && agent.id === supAgent.id ? (actionError ?? stopNote) : null
          }
          onClose={() => setAgent(null)}
        />
      )}
    </>
  );
  if (presentation === "panel") return <View style={styles.sidePanel}>{body}</View>;
  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaProvider>
        <SafeAreaView style={styles.sheet}>{body}</SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}
