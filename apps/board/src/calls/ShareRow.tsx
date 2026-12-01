import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { type ReactNode, useContext } from "react";

import { callNotesForYouId } from "../domain/callNotes";
import type { ProjectCall, ProjectCallNotes, Share } from "../domain/projectCalls";
import { boardStoreAtom } from "../state/orchestrator";
import { callNotesRequestsAtom, deliverShare, notesRequestKey } from "./notesRequests";

const BUTTON = "shrink-0 rounded px-1.5 text-faint hover:bg-hover hover:text-fg";

/** One share: its board, filed or sending or failed, and Send again while it is not filed. */
export function ShareRow({
  project,
  call,
  share,
  notes,
  name,
  children,
}: {
  project: EnvironmentProject;
  call: ProjectCall;
  share: Share;
  notes: ProjectCallNotes;
  name: string;
  children: ReactNode;
}) {
  const registry = useContext(RegistryContext);
  const forYou = useAtomValue(boardStoreAtom(`${project.id}/${share.board}`))?.forYou ?? "";
  const request = useAtomValue(callNotesRequestsAtom)[notesRequestKey(share.board, share.id)];
  const filed = forYou.includes(`"${callNotesForYouId(share.id, "filed")}"`);
  const status = filed
    ? "Filed"
    : request?.status === "sending"
      ? "Sending"
      : request?.status === "sent"
        ? "Sent"
        : request?.status === "failed"
          ? `Failed: ${request.message}`
          : "Not filed yet";
  return (
    <div data-testid="routing-share" data-board={share.board}>
      <p className="flex items-center gap-1">
        <span className="font-semibold text-muted">{name}</span>
        <span className="min-w-0 flex-1 truncate text-faint">{status}</span>
        {!filed && request?.status !== "sending" && (
          <button
            type="button"
            className={BUTTON}
            onClick={() => void deliverShare(registry, project, call, share, notes)}
          >
            Send again
          </button>
        )}
      </p>
      <ul className="flex flex-col gap-0.5">{children}</ul>
    </div>
  );
}
