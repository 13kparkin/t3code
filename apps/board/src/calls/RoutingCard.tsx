import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import * as Result from "effect/Result";
import { type MouseEvent, useContext, useState } from "react";

import { BOARDS_DIR } from "../domain/board";
import {
  type ItemRef,
  PROJECT_DIR,
  type ProjectCall,
  type ProjectCallNotes,
  routedItems,
  sendTargets,
} from "../domain/projectCalls";
import { parseTickets } from "../domain/ticket";
import { boardEngine } from "../state/boards";
import type { ValidBoard } from "../store/boardFiles";
import { ContextMenu } from "../ui/ContextMenu";
import type { PopMenuItem } from "../ui/MenuList";
import { ShareRow } from "./ShareRow";
import {
  callNotesRequestsAtom,
  notesRequestKey,
  requestCallRouting,
  routerNotesAtom,
  routerNotesKey,
  sendItems,
} from "./notesRequests";

const BUTTON = "shrink-0 rounded px-1.5 text-faint hover:bg-hover hover:text-fg";
const STALE_MS = 30 * 60 * 1000;

const label = (notes: ProjectCallNotes, item: ItemRef) => {
  if (item.list === "ticketNotes") {
    const note = notes.ticketNotes[item.index];
    return note === undefined ? "" : `${note.ticket}: ${note.text}`;
  }
  const work = notes.newWork[item.index];
  return work === undefined ? "" : `New work: ${work.title}`;
};

/** Where a project call's notes went, on every board of the project, with Send to…, Send again and Route notes. */
export function RoutingCard({
  project,
  call,
  boards,
  now,
}: {
  project: EnvironmentProject;
  call: ProjectCall;
  /** The project's unarchived boards. */
  boards: ReadonlyArray<ValidBoard>;
  now: number;
}) {
  const registry = useContext(RegistryContext);
  const notes = useAtomValue(routerNotesAtom(routerNotesKey(project, call.id)));
  const routing = useAtomValue(callNotesRequestsAtom)[notesRequestKey(PROJECT_DIR, call.id)];
  const [menu, setMenu] = useState<{
    at: { x: number; y: number };
    items: ReadonlyArray<PopMenuItem>;
  } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const nameOf = (folder: string) =>
    boards.find((listed) => listed.folder === folder)?.board.name ?? folder;

  if (call.shares === undefined || notes?.kind !== "ok") {
    const host = call.routing === undefined ? null : nameOf(call.routing.host);
    const status =
      routing?.status === "failed"
        ? routing.message
        : routing?.status === "sending"
          ? "Asking a board's orchestrator to route the notes."
          : notes?.kind === "invalid"
            ? notes.message
            : host === null
              ? "Not routed yet."
              : notes?.kind === "ok"
                ? "Routing the notes."
                : call.routing !== undefined && now - Date.parse(call.routing.askedAt) > STALE_MS
                  ? `No notes from ${host} yet.`
                  : `Waiting for ${host}'s call-router.`;
    return (
      <div data-testid="routing-card" className="flex flex-col gap-1 text-[11px]">
        <p className="font-semibold text-muted">Routing</p>
        <p role="status" className="break-words text-faint">
          {status}
        </p>
        {call.shares === undefined && (
          <button
            type="button"
            className={`${BUTTON} self-start`}
            onClick={() => void requestCallRouting(registry, project, call)}
          >
            Route notes
          </button>
        )}
      </div>
    );
  }

  const routed = notes.notes;
  const shares = call.shares;
  const items = routedItems(routed, shares);
  const openSendTo = async (
    event: MouseEvent<HTMLButtonElement>,
    item: ItemRef,
    current: string | null,
  ) => {
    const at = { x: event.clientX, y: event.clientY };
    const { files } = boardEngine(registry, project.environmentId);
    const keyed = [];
    for (const listed of boards) {
      const text = await files
        .read(project.workspaceRoot, `${BOARDS_DIR}/${listed.folder}/tickets.json`)
        .catch(() => null);
      const parsed = text === null ? null : parseTickets(text);
      const keys =
        parsed !== null && Result.isSuccess(parsed)
          ? parsed.success.map((ticket) => ticket.key)
          : [];
      keyed.push({ folder: listed.folder, keys: new Set(keys) });
    }
    const targets = sendTargets(routed, item, keyed, current);
    setMenu({
      at,
      items:
        targets.length === 0
          ? [{ label: "No other board has this ticket", disabled: true, onSelect: () => {} }]
          : targets.map((folder) => ({
              label: nameOf(folder),
              onSelect: () =>
                void sendItems(registry, project, call, [item], folder, routed).then(setFailure),
            })),
    });
  };
  const sendTo = (item: ItemRef, current: string | null) => (
    <button
      type="button"
      className={BUTTON}
      onClick={(event) => void openSendTo(event, item, current)}
    >
      Send to…
    </button>
  );
  const itemRow = (item: ItemRef, board: string | null, here: string | null) => (
    <li key={`${item.list}:${item.index}`} className="flex items-start gap-1">
      <span className="min-w-0 flex-1 break-words">{label(routed, item)}</span>
      {board === here ? (
        sendTo(item, board)
      ) : (
        <span className="shrink-0 text-faint">
          moved to {board === null ? "no board" : nameOf(board)}
        </span>
      )}
    </li>
  );
  const unrouted = items.filter((entry) => entry.board === null);
  return (
    <div data-testid="routing-card" className="flex flex-col gap-1.5 text-[11px]">
      <p className="font-semibold text-muted">Routing</p>
      {shares.length === 0 && unrouted.length === 0 && (
        <p className="text-faint">The call had nothing for any board.</p>
      )}
      {shares.map((share) => (
        <ShareRow
          key={`${share.id}:${share.board}`}
          project={project}
          call={call}
          share={share}
          notes={routed}
          name={nameOf(share.board)}
        >
          {share.items.map((item) =>
            itemRow(
              item,
              items.find((entry) => entry.ref.list === item.list && entry.ref.index === item.index)
                ?.board ?? null,
              share.board,
            ),
          )}
        </ShareRow>
      ))}
      {unrouted.length > 0 && (
        <div data-testid="routing-no-board">
          <p className="font-semibold text-muted">No board</p>
          <ul className="flex flex-col gap-0.5">
            {unrouted.map((entry) => itemRow(entry.ref, null, null))}
          </ul>
        </div>
      )}
      {failure !== null && (
        <p role="alert" className="break-words text-red-400">
          {failure}
        </p>
      )}
      {menu !== null && (
        <ContextMenu
          at={menu.at}
          label="Send to"
          items={menu.items}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
