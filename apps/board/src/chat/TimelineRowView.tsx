import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { memo, useMemo } from "react";

import { AssistantRow } from "./AssistantRow";
import { MediaHostContext } from "./HostImage";
import type { TimelineRow } from "./timeline";
import { UserRow } from "./UserRow";
import { WorkRow } from "./WorkRow";

export const TimelineRowView = memo(function TimelineRowView({
  row,
  brief,
  environmentId,
  threadId,
}: {
  row: TimelineRow;
  brief: boolean;
  environmentId: EnvironmentId;
  threadId: ThreadId;
}) {
  const media = useMemo(() => ({ environmentId, threadId }), [environmentId, threadId]);
  switch (row.kind) {
    case "user":
      return <UserRow text={row.text} brief={brief} at={row.at} delivery={row.delivery} />;
    case "assistant":
      return (
        <MediaHostContext value={media}>
          <AssistantRow
            text={row.text}
            streaming={row.streaming}
            at={row.at}
            turnStartedAt={row.turnStartedAt}
          />
        </MediaHostContext>
      );
    case "work":
      return (
        <MediaHostContext value={media}>
          <WorkRow steps={row.steps} environmentId={environmentId} />
        </MediaHostContext>
      );
    case "notice":
      return (
        <p
          role={row.error ? "alert" : "status"}
          className={`break-words whitespace-pre-wrap ${row.error ? "text-red-400" : "text-faint"}`}
        >
          {row.text}
        </p>
      );
  }
});
