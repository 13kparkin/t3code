import { Circle } from "lucide-react";

import { useProjectCalls } from "../calls/useProjectCalls";
import { SidebarRow } from "./SidebarRow";

export function RecordProjectCallRow({
  projectId,
  onClick,
}: {
  projectId: string;
  onClick: () => void;
}) {
  const { boards } = useProjectCalls(projectId);
  if (boards.length < 2) return null;
  return (
    <SidebarRow
      depth={1}
      icon={<Circle className="size-2.5 fill-red-500 text-red-500" />}
      title="Record a project call"
      onClick={onClick}
    />
  );
}
