import { mergeSkills } from "@agent-board/app/chat/agentSkills";
import {
  type ActiveQueuedEdit,
  cancelTarget,
  editTarget,
  isQueuedRunPresent,
  queuedEditSubmitText,
  type QueueRow,
  queueRows,
  reconcileQueuedEditLeave,
  shouldLeaveOnSaveFailure,
  shouldLeaveQueuedEdit,
} from "@agent-board/app/chat/queue";
import {
  detectSlashTrigger,
  itemsForTrigger,
  replaceTrigger,
  type SlashItem,
  slashMessage,
} from "@agent-board/app/chat/slash";
import type { TimelineSource } from "@agent-board/app/chat/timeline";
import { emptyText } from "@agent-board/app/chat/triggerLookup.logic";
import type { PickerValue } from "@agent-board/app/domain/picker";
import { baseInstanceId } from "@agent-board/app/domain/orchestratorInstanceId";
import { pickableInstances } from "@agent-board/app/providers/providers";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  resolveProviderSkillsForCwd,
  resolveProviderSlashCommandsForCwd,
  resolveProvidersForCwd,
} from "@t3tools/client-runtime/providerSkills";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  deriveThreadQueueWorkflowState,
  threadSupportsProviderHandoff,
} from "@t3tools/client-runtime/state/thread-workflows";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "../AppText";
import { AppTextInput } from "../AppTextInput";
import { connectedEnvironmentAtom } from "../board/files";
import { serverEnvironment } from "../connection/engine";
import { ChoiceButton } from "../foryou/ChoiceButton";
import { ModelPickerSheet } from "../settings/ui/ModelPickerSheet";
import {
  cancelQueuedTurn,
  editQueuedTurn,
  forYouEngine,
  sendTurn,
  steerQueuedTurn,
  stopTurn,
} from "../state/threads";
import { styles } from "../styles";
import {
  overrideModelSelection,
  resolveComposerModelChange,
  shownComposerPick,
} from "./composerModel";
import { triggerMobileAgentSkills, useMobileAgentSkills } from "./agentSkills";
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
            workflow.queuedRuns.map(({ messageId, text, run, message }) => ({
              messageId,
              text,
              runId: run.id,
              editable: message?.context?.guest === undefined,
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
  const [override, setOverride] = useState<PickerValue | null>(null);
  const queueLoaded = streaming && projection !== null && source !== null;
  const [editing, setEditing] = useState<ActiveQueuedEdit | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savingRef = useRef(false);
  const queueRef = useRef(queue);
  const queueLoadedRef = useRef(queueLoaded);
  const draftRef = useRef(draft);
  useLayoutEffect(() => {
    queueRef.current = queue;
  }, [queue]);
  useLayoutEffect(() => {
    queueLoadedRef.current = queueLoaded;
  }, [queueLoaded]);
  useLayoutEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  const text = draft.trim();

  const leaveEditing = (active: ActiveQueuedEdit, currentDraft: string) => {
    const recovered = reconcileQueuedEditLeave(active, currentDraft);
    setEditing(null);
    setDraft(recovered.draft);
    setCursor(recovered.draft.length);
    setError(recovered.notice);
  };

  if (shouldLeaveQueuedEdit(editing, threadId, queue, busy, queueLoaded)) {
    leaveEditing(editing, draft);
  }

  const config = useAtomValue(serverEnvironment.configValueAtom(streaming ? environmentId : null));
  const providersForCwd = useMemo(
    () => resolveProvidersForCwd(config?.providers ?? [], cwd),
    [config?.providers, cwd],
  );
  const instances = useMemo(() => pickableInstances(providersForCwd), [providersForCwd]);
  const configuredInstanceIds = useMemo(
    () => new Set(Object.keys(config?.settings.providerInstances ?? {})),
    [config?.settings.providerInstances],
  );
  const shownPick = shownComposerPick(instances, thread?.modelSelection ?? null, override);
  const stayOnInstanceId =
    projection !== null &&
    thread !== null &&
    projection.runs.length > 0 &&
    !threadSupportsProviderHandoff(projection)
      ? baseInstanceId(thread.modelSelection.instanceId)
      : null;
  const provider =
    thread === null
      ? undefined
      : providersForCwd.find((entry) => entry.instanceId === shownPick.instanceId);
  const { refresh } = useWorkspaceSnapshot(environmentId, provider?.instanceId, cwd);
  const agentSkills = useMobileAgentSkills(environmentId, cwd, config?.providers);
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
          skills: mergeSkills(resolveProviderSkillsForCwd(provider, cwd), agentSkills),
          canClear: canFresh,
          driver: provider.driver,
          files: found.files,
          pullRequests: found.pullRequests,
        }).filter((item) => item.action !== "model");

  // A command sent over a dropped socket waits for it with no sign, so the composer refuses it up front.
  const run = async (
    action: () => Promise<string | null>,
    onDone?: () => void,
    clearError = true,
  ) => {
    if (!connected) {
      setError("Not connected to the engine. Try again once Settings shows Connected.");
      return;
    }
    setBusy(true);
    if (clearError) setError(null);
    const failure = await action();
    setBusy(false);
    if (failure === null) onDone?.();
    else setError(failure);
  };

  const edit = (value: string) => {
    const next = detectSlashTrigger(value, cursor + value.length - draft.length);
    if (trigger === null && (next?.kind === "command" || next?.kind === "skill")) {
      triggerMobileAgentSkills(registry);
      refresh();
    }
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
    if (editing !== null) {
      if (savingRef.current) return;
      if (
        editing.threadId !== threadId ||
        (queueLoaded && !isQueuedRunPresent(queue, editing.runId))
      ) {
        leaveEditing(editing, draft);
        return;
      }
      const nextText = queuedEditSubmitText(draft);
      if (nextText === null) return;
      if (!connected) {
        setError("Not connected to the engine. Try again once Settings shows Connected.");
        return;
      }
      const active = editing;
      savingRef.current = true;
      setBusy(true);
      setError(null);
      void (async () => {
        let failure: string | null;
        try {
          failure = await editQueuedTurn(registry, environmentId, threadId, active.runId, nextText);
        } finally {
          savingRef.current = false;
          setBusy(false);
        }
        if (failure === null) {
          setDraft(active.stashedDraft);
          setCursor(active.stashedDraft.length);
          setEditing(null);
          return;
        }
        if (
          shouldLeaveOnSaveFailure(failure, queueRef.current, active.runId, queueLoadedRef.current)
        ) {
          leaveEditing(active, draftRef.current);
          return;
        }
        setError(failure);
      })();
      return;
    }
    const modelSelection = overrideModelSelection(
      instances,
      override,
      thread?.modelSelection.instanceId ?? null,
      configuredInstanceIds,
    );
    onSend();
    void run(
      () =>
        thread === null
          ? forYouEngine(registry, environmentId, threadId).message(async () => text)
          : sendTurn(registry, environmentId, thread, text, { live, fresh, modelSelection }),
      () => {
        setDraft("");
        setFresh(false);
      },
    );
  };

  const beginEdit = (row: QueueRow) => {
    if (savingRef.current) return;
    const target = editTarget(row);
    if (target === null) return;
    if (editing?.runId === target.runId) return;
    setError(null);
    const stashedDraft = editing === null ? draft : editing.stashedDraft;
    setEditing({
      threadId,
      runId: target.runId,
      originalText: target.text,
      stashedDraft,
    });
    setDraft(target.text);
    setCursor(target.text.length);
  };

  const cancelEdit = () => {
    if (editing === null || savingRef.current) return;
    setDraft(editing.stashedDraft);
    setCursor(editing.stashedDraft.length);
    setEditing(null);
    setError(null);
  };

  const remove = (row: QueueRow) => {
    if (savingRef.current) return;
    const target = cancelTarget(row);
    if (target?.kind === "run") {
      if (!connected) {
        setError("Not connected to the engine. Try again once Settings shows Connected.");
        return;
      }
      const clearing = editing?.runId === target.runId;
      if (clearing) leaveEditing(editing, draftRef.current);
      void run(
        () => cancelQueuedTurn(registry, environmentId, threadId, target.runId),
        undefined,
        !clearing,
      );
    }
  };

  const pickModel = (next: PickerValue) => {
    const checked = resolveComposerModelChange({
      next,
      stayOnInstanceId,
      threadInstanceId: thread?.modelSelection.instanceId ?? null,
      configuredInstanceIds,
    });
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setError(null);
    setOverride(checked.value);
  };

  const steerNow = (row: QueueRow) => {
    if (savingRef.current) return;
    const queued = row.runId;
    if (steer !== null && queued !== null) {
      if (!connected) {
        setError("Not connected to the engine. Try again once Settings shows Connected.");
        return;
      }
      const clearing = editing?.runId === queued;
      if (clearing) leaveEditing(editing, draftRef.current);
      void run(
        () => steerQueuedTurn(registry, environmentId, threadId, queued, steer),
        undefined,
        !clearing,
      );
    }
  };

  return (
    <View style={styles.composer}>
      {trigger !== null && (
        <TriggerMenu items={items} empty={emptyText(found.status, trigger.kind)} onPick={pick} />
      )}
      <QueueStrip
        rows={queue}
        canSteer={steer !== null}
        editingRunId={editing?.runId ?? null}
        onEdit={beginEdit}
        onDelete={remove}
        onSteer={steerNow}
      />
      {editing !== null && (
        <View style={styles.cardRow}>
          <AppText style={[styles.muted, styles.fill]}>Editing queued message</AppText>
          <Pressable accessibilityRole="button" onPress={cancelEdit} hitSlop={8}>
            <AppText style={styles.link}>Cancel</AppText>
          </Pressable>
        </View>
      )}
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
        {live && text === "" && editing === null ? (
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
            disabled={busy || text === "" || (fresh && thread === null && editing === null)}
            onPress={send}
          >
            {busy ? (editing === null ? "Sending" : "Saving") : editing === null ? "Send" : "Save"}
          </ChoiceButton>
        )}
      </View>
      {instances.length > 0 && editing === null && (
        <ModelPickerSheet
          label="Orchestrator model"
          instances={instances}
          value={shownPick}
          disabled={busy}
          onChange={pickModel}
        />
      )}
    </View>
  );
}
