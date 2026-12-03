import { Circle, Monitor } from "lucide-react";

import { useProjectCalls } from "../calls/useProjectCalls";
import { SidebarRow } from "./SidebarRow";

export function RecordProjectCallRow({
  projectId,
  screenUnavailable,
  onClick,
}: {
  projectId: string;
  /** Why the screen form cannot run on this PC, or null. */
  screenUnavailable: string | null;
  onClick: (screen: boolean) => void;
}) {
  const { boards } = useProjectCalls(projectId);
  if (boards.length < 2) return null;
  return (
    <>
      <SidebarRow
        depth={1}
        icon={<Circle className="size-2.5 fill-red-500 text-red-500" />}
        title="Record a project call"
        onClick={() => onClick(false)}
      />
      <SidebarRow
        depth={1}
        icon={<Monitor className="size-3.5" />}
        title="Record a project call with screen"
        disabled={screenUnavailable !== null}
        onClick={() => onClick(true)}
      />
      {screenUnavailable !== null && (
        <p className="py-0.5 pr-2 pl-9 text-[11px] break-words text-faint">{screenUnavailable}</p>
      )}
    </>
  );
}
