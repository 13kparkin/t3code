import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  type AtomCommand,
  type AtomCommandResult,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type ScheduledTask,
  scheduledTaskThreadMode,
} from "@t3tools/contracts";
import { useContext, useState } from "react";

import { AgentLog } from "../board/AgentLog";
import { buttonClass } from "../settings/controls/buttonClass";
import { Switch } from "../settings/controls/Switch";
import { failureText } from "../settings/failureText";
import { SettingsRow } from "../settings/SettingsRow";
import { clockAtom } from "../state/prStatus";
import { serverEnvironment } from "../state/server";
import { nextRunText, scheduleLabel } from "./automationDraft";

const STATUS_TEXT = {
  never: null,
  running: "Running",
  succeeded: "Last run succeeded",
  failed: "Last run failed",
} satisfies Record<ScheduledTask["lastRunStatus"], string | null>;

export function AutomationRow({
  environmentId,
  task,
  timeZone,
  projectTitle,
  onEdit,
}: {
  environmentId: EnvironmentId;
  task: ScheduledTask;
  timeZone: string | undefined;
  projectTitle: string | undefined;
  /** Null for a webhook task, which only T3 edits. */
  onEdit: (() => void) | null;
}) {
  const registry = useContext(RegistryContext);
  const now = useAtomValue(clockAtom);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [threadOpen, setThreadOpen] = useState(false);
  // A new-thread task starts a thread per run and keeps none, so there is no thread to link.
  const threadId = scheduledTaskThreadMode(task) === "new_thread" ? null : task.threadId;
  const isWebhook = task.schedule.type === "webhook";

  const act = async (command: () => Promise<AtomCommandResult<unknown, unknown>>) => {
    setBusy(true);
    setFailure(null);
    const result = await command();
    setBusy(false);
    if (result._tag === "Failure") setFailure(failureText(result));
    return result._tag === "Success";
  };
  const run = <W, A, E>(command: AtomCommand<W, A, E>, input: W) =>
    act(() => runAtomCommand(registry, command, input, { reportFailure: false }));

  const status = STATUS_TEXT[task.lastRunStatus];
  const description = [
    scheduleLabel(task.schedule, timeZone, task.nextRunAt),
    nextRunText(task, now),
    projectTitle,
    status,
  ]
    .filter((part) => part !== null && part !== undefined)
    .join(" · ");

  return (
    <SettingsRow
      title={task.title}
      description={description}
      control={
        <span className="flex items-center gap-2">
          <Switch
            label={task.enabled ? `Pause ${task.title}` : `Resume ${task.title}`}
            checked={task.enabled}
            disabled={busy}
            onChange={(enabled) =>
              void run(serverEnvironment.setScheduledTaskEnabled, {
                environmentId,
                input: { id: task.id, enabled },
              })
            }
          />
          {!isWebhook && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(serverEnvironment.runScheduledTaskNow, {
                  environmentId,
                  input: { id: task.id },
                }).then((ran) => ran && setThreadOpen(true))
              }
              className={buttonClass}
            >
              Run now
            </button>
          )}
          {onEdit !== null && (
            <button type="button" disabled={busy} onClick={onEdit} className={buttonClass}>
              Edit
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirming(true)}
            className={buttonClass}
          >
            Delete
          </button>
        </span>
      }
    >
      <p className="line-clamp-2 text-xs text-muted">{task.prompt}</p>
      {task.lastRunError !== null && (
        <p className="text-xs break-words text-red-400">{task.lastRunError}</p>
      )}
      {isWebhook && <p className="text-xs text-faint">Webhook automations are edited in T3.</p>}
      {threadId === null ? (
        <p className="text-xs text-faint">
          {scheduledTaskThreadMode(task) === "new_thread"
            ? "Each run starts its own thread."
            : threadOpen
              ? "Starting its thread."
              : "Its thread starts on the first run."}
        </p>
      ) : (
        <button
          type="button"
          aria-expanded={threadOpen}
          onClick={() => setThreadOpen(!threadOpen)}
          className="self-start text-xs text-muted underline hover:text-fg"
        >
          {threadOpen ? "Hide thread" : "Open thread"}
        </button>
      )}
      {threadOpen && threadId !== null && (
        <div className="flex h-96 flex-col overflow-hidden rounded-md border border-line">
          <AgentLog environmentId={environmentId} threadId={threadId} role="Automation" />
        </div>
      )}
      {confirming && (
        <div
          role="alertdialog"
          aria-label={`Delete ${task.title}?`}
          className="flex flex-col gap-2 rounded-md border border-red-400/40 p-2.5"
        >
          <p>Delete this automation? It stops running. Its thread stays.</p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(serverEnvironment.deleteScheduledTask, {
                  environmentId,
                  input: { id: task.id },
                }).then(() => setConfirming(false))
              }
              className="rounded-md bg-red-500 px-2.5 py-1 font-medium text-white hover:bg-red-400"
            >
              Delete automation
            </button>
            <button type="button" onClick={() => setConfirming(false)} className={buttonClass}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {failure !== null && (
        <p role="alert" className="text-xs break-words text-red-400">
          {failure}
        </p>
      )}
    </SettingsRow>
  );
}
