import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { useMemo, useState } from "react";

import { PendingQuestions } from "../chat/PendingQuestions";
import { timelineSource } from "../chat/projectionSource";
import { createTimeline } from "../chat/timeline";
import { TimelineRowView } from "../chat/TimelineRowView";
import { useEnvironmentThread } from "../state/threads";
import { useFollowBottom } from "../ui/useFollowBottom";

export function AgentLog({
  environmentId,
  threadId,
  role,
}: {
  environmentId: EnvironmentId;
  threadId: string;
  role: string;
}) {
  const id = ThreadId.make(threadId);
  const state = useEnvironmentThread(environmentId, id);
  const projection = Option.getOrNull(state.data);
  const [rowsOf] = useState(createTimeline);
  const rows = useMemo(
    () => (projection === null ? [] : rowsOf(timelineSource(projection))),
    [projection, rowsOf],
  );
  const { scroller, content, ...follow } = useFollowBottom();
  const failure = Option.getOrNull(state.error);
  return (
    <>
      <div
        ref={scroller}
        data-testid="ticket-log"
        role="log"
        aria-label={`${role} thread log`}
        {...follow}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <div ref={content} className="flex flex-col gap-3 px-3 py-3">
          {projection === null && failure !== null && (
            <p role="alert" className="text-red-400">
              {failure}
            </p>
          )}
          {projection === null && failure === null && (
            <p className="text-faint">Reading the thread</p>
          )}
          {projection !== null && rows.length === 0 && <p className="text-faint">Nothing yet</p>}
          {rows.map((row) => (
            <TimelineRowView
              key={row.id}
              row={row}
              brief={false}
              environmentId={environmentId}
              threadId={id}
            />
          ))}
        </div>
      </div>
      <PendingQuestions environmentId={environmentId} threadId={id} projection={projection} />
    </>
  );
}
