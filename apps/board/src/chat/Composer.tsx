import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  resolveProviderSkillsForCwd,
  resolveProviderSlashCommandsForCwd,
  resolveProvidersForCwd,
} from "@t3tools/client-runtime/providerSkills";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { threadSupportsProviderHandoff } from "@t3tools/client-runtime/state/thread-workflows";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  MessageId,
  type OrchestrationV2ThreadProjection,
  ProviderInstanceId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { flushSync } from "react-dom";
import {
  type Dispatch,
  type FormEvent,
  type KeyboardEvent,
  type SetStateAction,
  useCallback,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { baseInstanceId } from "../domain/orchestratorInstanceId";
import type { PickerValue } from "../domain/picker";
import { NO_PICK, pickableInstances, pickOf } from "../providers/providers";
import { failureText } from "../settings/failureText";
import { newId } from "../state/boards";
import { engineConnectionAtom } from "../state/projects";
import { engineProvidersAtom, serverEnvironment } from "../state/server";
import { cancelQueued, editQueued, interruptTurn, startTurn, steerQueued } from "../state/threads";
import type { ChatSubject } from "./chatSubject";
import { attachmentInputs, pastedFiles } from "./attachments";
import { useComposerDrop } from "./cardAttachment";
import { mergeSkills } from "./agentSkills";
import { agentSkillsAtom } from "./skills";
import { prepareSend } from "./prepareSend";
import { AttachedFiles } from "./AttachedFiles";
import { ComposerActions } from "./ComposerActions";
import { registerComposerReceiver } from "./composerHandoff";
import { FailedSends } from "./FailedSends";
import { FreshNotice } from "./FreshNotice";
import { type ComposerPlacement, composerPlacement } from "./composerPlacement";
import { ModelPicker } from "./ModelPicker";
import {
  composerEscapeAction,
  detectSecretChips,
  removeSecretChip,
  type SecretChip,
  toggleSecretReveal,
} from "./pastedSecrets";
import { SecretChips } from "./SecretChips";
import {
  detectSlashTrigger,
  itemsForTrigger,
  replaceTrigger,
  type SlashAction,
  type SlashItem,
  type SlashTrigger,
  slashMessage,
} from "./slash";
import { MARK_SLASH, SlashMenu, slashOptionId } from "./SlashMenu";
import { cancelTarget, editTarget, queuedEditSubmitText, type QueueRow } from "./queue";
import { QueueStrip } from "./QueueStrip";
import type { PendingSend } from "./timeline";
import { useTriggerLookup, useWorkspaceSnapshot } from "./composerSources";
import { emptyText } from "./triggerLookup.logic";

const SLIDE = "transition-[width,transform] duration-200 ease-out motion-reduce:transition-none";
const PLACEMENT_CLASS = {
  sidebar: "w-full",
  corner: `w-[38%] min-w-72 ${SLIDE}`,
  center: `w-[min(36rem,100%)] ${SLIDE}`,
} as const satisfies Record<ComposerPlacement, string>;

const SWITCH_BLOCKED =
  "This thread does not support switching providers after it has started. Start a new thread to use this model.";

/**
 * The box that sends a message to a thread or stops its turn, with the model picker for the
 * next turn and the menu that opens on a `/`, `$`, `@`, or `#` word anywhere in the message.
 */
export function Composer({
  project,
  chat,
  threadShown,
  onToggleThread,
  threadId,
  projection,
  live,
  failed,
  queue,
  steer,
  setSends,
}: {
  project: EnvironmentProject;
  chat: ChatSubject;
  /** The box sits under its thread rather than in the dock. */
  threadShown: boolean;
  onToggleThread: (() => void) | null;
  threadId: ThreadId;
  projection: OrchestrationV2ThreadProjection | null;
  live: boolean;
  failed: ReadonlyArray<PendingSend>;
  queue: ReadonlyArray<QueueRow>;
  /** The running turn a queued message can be steered into, or null when none can take one. */
  steer: RunId | null;
  setSends: Dispatch<SetStateAction<ReadonlyArray<PendingSend>>>;
}) {
  const registry = useContext(RegistryContext);
  const { environmentId, workspaceRoot: cwd } = project;
  const menuId = useId();
  const label = chat.kind === "orchestrator" ? "Message the orchestrator" : "Message this agent";
  const input = useRef<HTMLTextAreaElement | null>(null);

  const [draft, setDraft] = useState("");
  const [cursor, setCursor] = useState(0);
  const [active, setActive] = useState(0);
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const [modelOpen, setModelOpen] = useState(false);
  const [override, setOverride] = useState<PickerValue | null>(null);
  const [fresh, setFresh] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{
    readonly runId: RunId;
    readonly stashedDraft: string;
  } | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [secretChips, setSecretChips] = useState<ReadonlyArray<SecretChip>>([]);
  const [focused, setFocused] = useState(false);
  const picker = useRef<HTMLInputElement | null>(null);
  const shell = useRef<HTMLDivElement | null>(null);
  const deleted = useRef(new Set<string>());
  // Sends whose turn is already on its way, which can no longer be taken back.
  const [dispatched, setDispatched] = useState<ReadonlySet<string>>(new Set());
  // Sends go out one at a time, so a quick follow-up cannot overtake one still uploading files.
  const outbox = useRef<Promise<void>>(Promise.resolve());

  const connected = useAtomValue(engineConnectionAtom).state.phase === "connected";
  const placement = composerPlacement({
    threadShown,
    focused,
    filled: draft !== "" || files.length > 0 || modelOpen,
  });
  const providers = useAtomValue(engineProvidersAtom);
  const providersForCwd = useMemo(() => resolveProvidersForCwd(providers, cwd), [providers, cwd]);
  const instances = useMemo(() => pickableInstances(providersForCwd), [providersForCwd]);
  const thread = projection?.thread ?? null;
  // The thread runs on an orchestrator instance, which the picker shows as the instance it copies.
  const shown =
    override ??
    (thread === null
      ? NO_PICK
      : pickOf(instances, {
          ...thread.modelSelection,
          instanceId: ProviderInstanceId.make(baseInstanceId(thread.modelSelection.instanceId)),
        }));
  const provider = providersForCwd.find((entry) => entry.instanceId === shown.instanceId);
  const { refresh } = useWorkspaceSnapshot(environmentId, provider?.instanceId, cwd);
  const canFresh =
    useAtomValue(serverEnvironment.configValueAtom(environmentId))?.environment.capabilities
      .freshContext === true && (projection?.messages.length ?? 0) > 0;
  const switchBlocked =
    projection !== null &&
    thread !== null &&
    projection.runs.length > 0 &&
    !threadSupportsProviderHandoff(projection)
      ? { reason: SWITCH_BLOCKED, stayOn: baseInstanceId(thread.modelSelection.instanceId) }
      : null;

  const agentSkills = useAtomValue(agentSkillsAtom(cwd));
  const trigger = useMemo(() => detectSlashTrigger(draft, cursor), [draft, cursor]);
  const open = trigger !== null && closedFor !== draft;
  const restIsBlank = draft.slice(cursor).trim() === "";
  const found = useTriggerLookup(project, open ? trigger : null);
  const ranked = useMemo(
    () =>
      open && provider !== undefined
        ? itemsForTrigger({
            trigger,
            restIsBlank,
            commands: resolveProviderSlashCommandsForCwd(provider, cwd),
            skills: mergeSkills(resolveProviderSkillsForCwd(provider, cwd), agentSkills),
            canClear: canFresh,
            driver: provider.driver,
            files: found.files,
            pullRequests: found.pullRequests,
          })
        : [],
    [
      open,
      trigger,
      restIsBlank,
      provider,
      cwd,
      canFresh,
      found.files,
      found.pullRequests,
      agentSkills,
    ],
  );
  const highlighted = Math.min(active, Math.max(ranked.length - 1, 0));
  const highlightedItem = open ? ranked[highlighted] : undefined;

  const addFiles = useCallback((added: File[]) => {
    setFiles((current) => {
      const next = [...current, ...added];
      const checked = attachmentInputs(next);
      if ("error" in checked) {
        setError(checked.error);
        return current;
      }
      setError(null);
      return next;
    });
  }, []);
  const insertExternalText = useCallback((snippet: string) => {
    setDraft((current) => {
      const next = current.trim() === "" ? snippet : `${current}\n\n${snippet}`;
      setCursor(next.length);
      return next;
    });
    input.current?.focus();
  }, []);
  const bindReceiver = useCallback(
    (node: HTMLDivElement | null) => {
      if (node === null) return;
      return registerComposerReceiver({
        addFiles,
        insertText: insertExternalText,
      });
    },
    [addFiles, insertExternalText],
  );
  const dropTarget = useComposerDrop(addFiles, chat.kind);

  const edit = (value: string, at: number) => {
    const next = trigger === null ? detectSlashTrigger(value, at) : null;
    if (MARK_SLASH && next !== null) performance.mark("board:slash-open");
    if (next?.kind === "command" || next?.kind === "skill") refresh();
    setActive(0);
    setClosedFor(null);
    setDraft(value);
    setCursor(at);
  };

  const runAction = (action: SlashAction, at: SlashTrigger) => {
    const next = replaceTrigger(draft, at, "");
    setDraft(next.text);
    setCursor(next.cursor);
    if (action === "model") setModelOpen(true);
    else setFresh(true);
  };

  const pick = (item: SlashItem) => {
    if (trigger === null) return;
    if (item.action !== null) {
      runAction(item.action, trigger);
      return;
    }
    const next = replaceTrigger(draft, trigger, `${slashMessage(item, "")} `);
    setActive(0);
    // The textarea must hold the text before the cursor can move past it.
    flushSync(() => setDraft(next.text));
    input.current?.setSelectionRange(next.cursor, next.cursor);
    setCursor(next.cursor);
  };

  const settle = (messageId: PendingSend["messageId"], state: PendingSend["state"]) =>
    setSends((all) =>
      all.map((send) => (send.messageId === messageId ? { ...send, state } : send)),
    );

  const fail = (messageId: PendingSend["messageId"], error: string) =>
    settle(messageId, { kind: "failed", error });

  const deliver = async (pending: PendingSend) => {
    if (deleted.current.has(pending.messageId)) return;
    if (projection === null) {
      fail(pending.messageId, "The thread is not loaded yet.");
      return;
    }
    const prepared = await prepareSend(
      registry,
      environmentId,
      pending,
      instances,
      projection.thread,
      live || queue.length > 0,
      chat.kind,
    );
    if ("error" in prepared) {
      fail(pending.messageId, prepared.error);
      return;
    }
    const { selection, standing, runtimeMode, attachments } = prepared;
    if (deleted.current.has(pending.messageId)) return;
    setDispatched((all) => new Set(all).add(pending.messageId));
    const result = await runAtomCommand(
      registry,
      startTurn,
      {
        environmentId,
        input: {
          threadId,
          message: {
            messageId: pending.messageId,
            role: "user",
            text: standing === null ? pending.text : `${standing}\n\n${pending.text}`,
            attachments,
          },
          runtimeMode: runtimeMode ?? projection.thread.runtimeMode,
          previousRuntimeMode: runtimeMode === null ? null : projection.thread.runtimeMode,
          interactionMode: projection.thread.interactionMode,
          ...(selection === null ? {} : { modelSelection: selection }),
          ...(pending.fresh ? { freshContext: true } : {}),
          // A message sent mid-turn waits in the queue, where it can be deleted or steered in.
          ...(live ? { dispatchMode: "queue" as const } : {}),
        },
      },
      { reportFailure: false },
    );
    if (result._tag !== "Success") fail(pending.messageId, failureText(result));
  };

  const enqueue = (pending: PendingSend) => {
    const run = outbox.current.then(() => deliver(pending));
    outbox.current = run.catch(() => undefined);
  };

  const send = (event?: FormEvent) => {
    event?.preventDefault();
    if (editing !== null) {
      void saveQueuedEdit();
      return;
    }
    const text = draft.trim();
    if (text === "") return;
    // A turn sent over a dropped socket waits for it with no sign, so the draft stays for a later send.
    if (!connected || projection === null) {
      setError(
        connected
          ? "The thread is not loaded yet. Your message is kept."
          : "Not connected to the engine. Your message is kept; send it again once the footer reads Engine connected.",
      );
      return;
    }
    const pending: PendingSend = {
      threadId,
      messageId: MessageId.make(newId()),
      text,
      files,
      fresh,
      shown,
      overridden: override !== null,
      state: { kind: "sending" },
    };
    setSends((all) => [...all, pending]);
    setDraft("");
    setCursor(0);
    setFiles([]);
    setFresh(false);
    setError(null);
    enqueue(pending);
    // One short cue that the message went, for when the thread that would show it is hidden.
    const cue = shell.current;
    if (cue !== null && !threadShown) {
      cue.classList.remove("composer-sent");
      void cue.offsetWidth;
      cue.classList.add("composer-sent");
    }
  };

  const retry = (pending: PendingSend) => {
    settle(pending.messageId, { kind: "sending" });
    enqueue(pending);
  };

  const editFailed = (pending: PendingSend) => {
    setSends((all) => all.filter((send) => send.messageId !== pending.messageId));
    const next = draft.trim() === "" ? pending.text : `${pending.text}\n\n${draft}`;
    setDraft(next);
    setCursor(next.length);
    setFiles([...pending.files, ...files]);
    if (pending.fresh) setFresh(true);
  };

  const beginEdit = (row: QueueRow) => {
    const target = editTarget(row);
    if (target === null) return;
    setError(null);
    const stashedDraft = editing === null ? draft : editing.stashedDraft;
    setEditing({ runId: target.runId, stashedDraft });
    setDraft(target.text);
    setCursor(target.text.length);
    setClosedFor(null);
    input.current?.focus();
  };

  const cancelEdit = () => {
    if (editing === null) return;
    setDraft(editing.stashedDraft);
    setCursor(editing.stashedDraft.length);
    setEditing(null);
    setError(null);
    input.current?.focus();
  };

  const saveQueuedEdit = async () => {
    if (editing === null) return;
    const text = queuedEditSubmitText(draft);
    if (text === null) return;
    if (!connected) {
      setError("Not connected to the engine. Your edit is kept.");
      return;
    }
    setError(null);
    const result = await runAtomCommand(
      registry,
      editQueued,
      { environmentId, input: { threadId, runId: editing.runId, text } },
      { reportFailure: false },
    );
    if (result._tag !== "Success") {
      setError(failureText(result));
      return;
    }
    setDraft(editing.stashedDraft);
    setCursor(editing.stashedDraft.length);
    setEditing(null);
  };

  const remove = async (row: QueueRow) => {
    const target = cancelTarget(row);
    if (target === null) return;
    setError(null);
    if (target.kind === "run" && editing?.runId === target.runId) {
      setDraft(editing.stashedDraft);
      setCursor(editing.stashedDraft.length);
      setEditing(null);
    }
    deleted.current.add(row.messageId);
    setSends((all) => all.filter((send) => send.messageId !== row.messageId));
    if (target.kind === "local") return;
    const result = await runAtomCommand(
      registry,
      cancelQueued,
      { environmentId, input: { threadId, runId: target.runId } },
      { reportFailure: false },
    );
    if (result._tag !== "Success") setError(failureText(result));
  };

  const steerNow = async (row: QueueRow) => {
    if (steer === null || row.runId === null) return;
    setError(null);
    const result = await runAtomCommand(
      registry,
      steerQueued,
      {
        environmentId,
        input: { threadId, queuedRunId: row.runId, targetRunId: steer },
      },
      { reportFailure: false },
    );
    if (result._tag !== "Success") setError(failureText(result));
  };

  const stop = async () => {
    setError(null);
    const result = await runAtomCommand(
      registry,
      interruptTurn,
      { environmentId, input: { threadId } },
      { reportFailure: false },
    );
    if (result._tag !== "Success") setError(failureText(result));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (open && found.status === "pending" && event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      return;
    }
    if (open && ranked.length > 0) {
      const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
      if (step !== 0) {
        setActive((highlighted + step + ranked.length) % ranked.length);
        event.preventDefault();
        return;
      }
      const chosen = ranked[highlighted];
      if (chosen !== undefined && (event.key === "Enter" || event.key === "Tab")) {
        if (event.key === "Enter" && event.shiftKey) return;
        pick(chosen);
        event.preventDefault();
        return;
      }
    }
    if (event.key === "Escape") {
      const action = composerEscapeAction({ open, editing: editing !== null, live });
      if (action === "close-menu") {
        setClosedFor(draft);
        event.preventDefault();
        return;
      }
      if (action === "cancel-edit") {
        cancelEdit();
        event.preventDefault();
        return;
      }
      if (action === "stop-turn") {
        void stop();
        event.preventDefault();
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      send();
      event.preventDefault();
    }
  };

  return (
    <div ref={bindReceiver} className="contents">
      <form
        {...dropTarget}
        onSubmit={send}
        // Only the text box opens the input, as T3 web skips its resting controls; a button that moved it would miss its click.
        onFocus={(event) => event.target instanceof HTMLTextAreaElement && setFocused(true)}
        onBlur={(event) => {
          if (!(
            event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
          ))
            setFocused(false);
        }}
        data-placement={placement}
        // In the dock the form sits at the right edge, and center moves it half the dock's width left.
        style={placement === "center" ? { transform: "translateX(calc(50% - 50cqw))" } : undefined}
        className={`relative flex flex-col gap-1.5 ${PLACEMENT_CLASS[placement]}`}
      >
        {open && (
          <SlashMenu
            id={menuId}
            items={ranked}
            empty={emptyText(found.status, trigger?.kind)}
            active={highlighted}
            onPick={pick}
            onHover={setActive}
          />
        )}
        <QueueStrip
          rows={queue}
          dispatched={dispatched}
          canSteer={steer !== null}
          editingRunId={editing?.runId ?? null}
          onEdit={beginEdit}
          onDelete={remove}
          onSteer={steerNow}
        />
        {editing !== null && (
          <div
            data-testid="editing-queued-banner"
            className="flex items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-1 text-[11px] text-muted"
          >
            <span className="min-w-0 flex-1">Editing queued message</span>
            <button
              type="button"
              onClick={() => void saveQueuedEdit()}
              disabled={queuedEditSubmitText(draft) === null}
              className="rounded px-1.5 py-0.5 text-fg hover:bg-hover disabled:opacity-50"
            >
              Save
            </button>
            <button
              type="button"
              onClick={cancelEdit}
              className="rounded px-1.5 py-0.5 hover:bg-hover hover:text-fg"
            >
              Cancel
            </button>
          </div>
        )}
        <FailedSends failed={failed} onRetry={retry} onEdit={editFailed} />
        {error !== null && (
          <p role="alert" className="mb-1.5 break-words text-red-400">
            {error}
          </p>
        )}
        {fresh && <FreshNotice onCancel={() => setFresh(false)} />}
        <div
          ref={shell}
          data-testid="composer-shell"
          className="flex flex-col gap-1 rounded-2xl border border-line bg-panel p-2 shadow-panel focus-within:border-muted"
        >
          <SecretChips
            chips={secretChips}
            onToggleReveal={(id) => setSecretChips((all) => toggleSecretReveal(all, id))}
            onPasteAsIs={(chip) => {
              insertExternalText(chip.value);
              setSecretChips((all) => removeSecretChip(all, chip.id));
            }}
            onRemove={(id) => setSecretChips((all) => removeSecretChip(all, id))}
          />
          {files.length > 0 && (
            <AttachedFiles
              files={files}
              onRemove={(at) => setFiles(files.filter((_, i) => i !== at))}
            />
          )}
          <div className="flex items-end gap-2">
            <textarea
              ref={input}
              value={draft}
              onChange={(event) => edit(event.target.value, event.target.selectionStart)}
              onSelect={(event) => setCursor(event.currentTarget.selectionStart)}
              onKeyDown={onKeyDown}
              onPaste={(event) => {
                const plainText = event.clipboardData.getData("text/plain");
                const pasted = pastedFiles(Array.from(event.clipboardData.files), plainText);
                if (pasted.length > 0) {
                  event.preventDefault();
                  addFiles(pasted);
                  return;
                }
                const detected = detectSecretChips(plainText, secretChips);
                if (detected !== null) {
                  event.preventDefault();
                  setSecretChips(detected.chips);
                  if (detected.remainingText !== "") insertExternalText(detected.remainingText);
                }
              }}
              rows={placement === "corner" ? 1 : 2}
              placeholder={label}
              aria-label={label}
              role="combobox"
              aria-expanded={open}
              aria-controls={open && ranked.length > 0 ? menuId : undefined}
              aria-autocomplete="list"
              aria-activedescendant={
                highlightedItem === undefined ? undefined : slashOptionId(menuId, highlightedItem)
              }
              className={`field-sizing-content max-h-40 min-w-0 ${placement === "corner" ? "min-h-6" : "min-h-10"} flex-1 resize-none bg-transparent text-fg outline-none placeholder:text-faint`}
            />
            <ComposerActions
              picker={picker}
              threadShown={threadShown}
              stopping={live && draft.trim() === ""}
              canSend={draft.trim() !== ""}
              onAttach={addFiles}
              onVoiceError={setError}
              onToggleThread={onToggleThread}
              onStop={() => void stop()}
            />
          </div>
          {placement !== "corner" && (
            <ModelPicker
              instances={instances}
              value={shown}
              onChange={setOverride}
              switchBlocked={switchBlocked}
              open={modelOpen}
              onOpenChange={(next) => {
                setModelOpen(next);
                if (!next) input.current?.focus();
              }}
            />
          )}
        </div>
      </form>
    </div>
  );
}
