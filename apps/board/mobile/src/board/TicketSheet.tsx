import { glanceLines } from "@agent-board/app/domain/glance";
import { evaluateReadiness } from "@agent-board/app/domain/readiness";
import { groupAgents } from "@agent-board/app/board/activeAgent";
import { ago } from "@agent-board/app/domain/ago";
import { cloudRunDriver, cloudRunLink, cloudStatus } from "@agent-board/app/domain/cloudRun";
import { STAGE_LABEL, type Ticket } from "@agent-board/app/domain/ticket";
import {
  type AgentView,
  RUN_STATE_LABEL,
  type ThreadAgentView,
} from "@agent-board/app/state/boardModel";
import { resolveAgentModelTag } from "@agent-board/app/providers/modelTag";
import { useAtomValue } from "@effect/atom-react";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";
import { Linking, Modal, Pressable, ScrollView, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../AppText";
import { ChatMarkdown } from "../chat/ChatMarkdown";
import { engineProvidersAtom } from "../connection/engine";
import { useOnScreen } from "../notifications/routing";
import { styles } from "../styles";
import { ProviderGlyph } from "./ProviderGlyph";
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
  ticket,
  tickets,
  decisions,
  agents,
  environmentId,
  now,
  reviewEnabled = true,
  presentation = "sheet",
  onClose,
}: {
  ticket: Ticket;
  tickets: ReadonlyArray<Ticket>;
  decisions: string | null;
  agents: ReadonlyArray<AgentView>;
  environmentId: EnvironmentId;
  now: number;
  reviewEnabled?: boolean;
  /** A page sheet over the screen, or the right panel beside the wide canvas, like the desktop's Ticket tab. */
  presentation?: "sheet" | "panel";
  onClose: () => void;
}) {
  const providers = useAtomValue(engineProvidersAtom);
  const [agent, setAgent] = useState<ThreadAgentView | null>(null);
  const [agentsOpen, setAgentsOpen] = useState(true);
  // Keyed by ticket, because the wide canvas keeps this panel when the user picks another ticket.
  const [shownFor, setShownFor] = useState<string | null>(null);
  const { builder, running, rest } = groupAgents(agents);
  const showRest = shownFor === ticket.key || rest.some((entry) => entry.id === agent?.id);
  const under = [...running, ...(showRest ? rest : [])];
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
                {builder !== null && card(builder)}
                {under.length > 0 && (
                  <View style={builder === null ? undefined : styles.subAgents}>
                    {under.map(card)}
                  </View>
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
          onClose={() => setAgent(null)}
          onOpenBrowser={
            presentation === "sheet"
              ? () => {
                  setAgent(null);
                  onClose();
                }
              : undefined
          }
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
