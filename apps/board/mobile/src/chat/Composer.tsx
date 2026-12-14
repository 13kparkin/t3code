import { cancelTarget, type QueueRow, queueRows } from "@agent-board/app/chat/queue";
import {
  detectSlashTrigger,
  itemsForTrigger,
  replaceTrigger,
  type SlashItem,
  slashMessage,
} from "@agent-board/app/chat/slash";
import type { TimelineSource } from "@agent-board/app/chat/timeline";
import { emptyText } from "@agent-board/app/chat/triggerLookup.logic";
import { baseInstanceId } from "@agent-board/app/domain/orchestratorInstanceId";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  resolveProviderSkillsForCwd,
  resolveProviderSlashCommandsForCwd,
  resolveProvidersForCwd,
} from "@t3tools/client-runtime/providerSkills";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { deriveThreadQueueWorkflowState } from "@t3tools/client-runtime/state/thread-workflows";
import type { OrchestrationV2ThreadProjection, ThreadId } from "@t3tools/contracts";
import { useContext, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "../AppText";
import { AppTextInput } from "../AppTextInput";
import { connectedEnvironmentAtom } from "../board/files";
import { serverEnvironment } from "../connection/engine";
import { ChoiceButton } from "../foryou/ChoiceButton";
import {
  cancelQueuedTurn,
  forYouEngine,
  sendTurn,
  steerQueuedTurn,
  stopTurn,
} from "../state/threads";
import { styles } from "../styles";
import { useTriggerLookup, useWorkspaceSnapshot } from "./composerSources";
import { threadLive } from "./chat";
import { QueueStrip } from "./QueueStrip";
import { TriggerMenu } from "./TriggerMenu";

/**
 * The desktop composer on the phone: send, which queues behind a running turn, Stop on an empty
 * box while it runs, the queue, and the `/`, `$`, `@` and `#` menu. Before the thread's data
 * arrives it sends a plain turn and shows no queue or menu items.
 */
export function Composer({
  project,
  threadId,
  projection,
  source,
  streaming,
  onSend,
}: {
  project: EnvironmentProject;
  threadId: ThreadId;
  projection: OrchestrationV2ThreadProjection | null;
  source: TimelineSource | null;
  /** False while the Chat tab is hidden or the app is in the background, as for the thread's stream. */
  streaming: boolean;
  onSend: () => void;
}) {
  const registry = useContext(RegistryContext);
  const { environmentId, workspaceRoot: cwd } = project;
  const thread = projection?.thread ?? null;
  const live = threadLive(projection);
  const workflow = useMemo(
    () => (projection === null ? null : deriveThreadQueueWorkflowState(projection)),
    [projection],
  );
  const queue = useMemo(
    () =>
      source === null || workflow === null
        ? []
        : queueRows(
            source,
            workflow.queuedRuns.map(({ messageId, text, run }) => ({
              messageId,
              text,
              runId: run.id,
            })),
            [],
            live,
          ),
    [source, workflow, live],
  );
  // The running turn a queued message can be steered into, or null when none can take one.
  const steer = workflow?.canPromoteToSteer ? (workflow.activeRun?.id ?? null) : null;
  const connected = useAtomValue(connectedEnvironmentAtom) === environmentId;
  const [draft, setDraft] = useState("");
  const [cursor, setCursor] = useState(0);
  const [selection, setSelection] = useState<{ start: number; end: number } | undefined>();
  const [fresh, setFresh] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = draft.trim();

  const config = useAtomValue(serverEnvironment.configValueAtom(streaming ? environmentId : null));
  const provider =
    thread === null
      ? undefined
      : resolveProvidersForCwd(config?.providers ?? [], cwd).find(
          (entry) => entry.instanceId === baseInstanceId(thread.modelSelection.instanceId),
        );
  const { refresh } = useWorkspaceSnapshot(environmentId, provider?.instanceId, cwd);
  const canFresh =
    config?.environment.capabilities.freshContext === true &&
    (projection?.messages.length ?? 0) > 0;
  const trigger = detectSlashTrigger(draft, cursor);
  const found = useTriggerLookup(project, trigger);
  // Switching models needs the PC's pstack folder, which only the desktop app reaches.
  const items =
    trigger === null || provider === undefined
      ? []
      : itemsForTrigger({
          trigger,
          restIsBlank: draft.slice(cursor).trim() === "",
          commands: resolveProviderSlashCommandsForCwd(provider, cwd),
          skills: resolveProviderSkillsForCwd(provider, cwd),
          canClear: canFresh,
          driver: provider.driver,
          files: found.files,
          pullRequests: found.pullRequests,
        }).filter((item) => item.action !== "model");

  // A command sent over a dropped socket waits for it with no sign, so the composer refuses it up front.
  const run = async (action: () => Promise<string | null>, onDone?: () => void) => {
    if (!connected) {
      setError("Not connected to the engine. Try again once Settings shows Connected.");
      return;
    }
    setBusy(true);
    setError(null);
    const failure = await action();
    setBusy(false);
    if (failure === null) onDone?.();
    else setError(failure);
  };

  const edit = (value: string) => {
    const next = detectSlashTrigger(value, cursor + value.length - draft.length);
    if (trigger === null && (next?.kind === "command" || next?.kind === "skill")) refresh();
    setDraft(value);
  };

  const pick = (item: SlashItem) => {
    if (trigger === null) return;
    const next = replaceTrigger(
      draft,
      trigger,
      item.action === null ? `${slashMessage(item, "")} ` : "",
    );
    if (item.action === "clear") setFresh(true);
    setDraft(next.text);
    setCursor(next.cursor);
    setSelection({ start: next.cursor, end: next.cursor });
  };

  const send = () => {
    onSend();
    void run(
      () =>
        thread === null
          ? forYouEngine(registry, environmentId, threadId).message(async () => text)
          : sendTurn(registry, environmentId, thread, text, { live, fresh }),
      () => {
        setDraft("");
        setFresh(false);
      },
    );
  };

  const remove = (row: QueueRow) => {
    const target = cancelTarget(row);
    if (target?.kind === "run")
      void run(() => cancelQueuedTurn(registry, environmentId, threadId, target.runId));
  };

  const steerNow = (row: QueueRow) => {
    const queued = row.runId;
    if (steer !== null && queued !== null)
      void run(() => steerQueuedTurn(registry, environmentId, threadId, queued, steer));
  };

  return (
    <View style={styles.composer}>
      {trigger !== null && (
        <TriggerMenu items={items} empty={emptyText(found.status, trigger.kind)} onPick={pick} />
      )}
      <QueueStrip rows={queue} canSteer={steer !== null} onDelete={remove} onSteer={steerNow} />
      {fresh && (
        <View style={styles.cardRow}>
          <AppText style={[styles.muted, styles.fill]}>
            The next message starts a fresh session.
          </AppText>
          <Pressable accessibilityRole="button" onPress={() => setFresh(false)} hitSlop={8}>
            <AppText style={styles.link}>Cancel</AppText>
          </Pressable>
        </View>
      )}
      {error !== null && (
        <AppText accessibilityRole="alert" style={styles.error}>
          {error}
        </AppText>
      )}
      <View style={styles.composerRow}>
        <AppTextInput
          value={draft}
          onChangeText={edit}
          selection={selection}
          onSelectionChange={({ nativeEvent }) => {
            setCursor(nativeEvent.selection.end);
            setSelection(undefined);
          }}
          editable={!busy}
          multiline
          placeholder="Message the orchestrator"
          accessibilityLabel="Message the orchestrator"
          style={styles.composerInput}
        />
        {live && text === "" ? (
          <ChoiceButton
            primary
            disabled={busy}
            onPress={() => void run(() => stopTurn(registry, environmentId, threadId))}
          >
            Stop
          </ChoiceButton>
        ) : (
          <ChoiceButton
            primary
            disabled={busy || text === "" || (fresh && thread === null)}
            onPress={send}
          >
            {busy ? "Sending" : "Send"}
          </ChoiceButton>
        )}
      </View>
    </View>
  );
}
