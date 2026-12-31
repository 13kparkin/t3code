import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { FileAudio, FileText, Folder, NotebookPen, Phone, X } from "lucide-react";
import { type MouseEvent, type ReactNode, useContext, useMemo, useRef, useState } from "react";

import { useArtifacts } from "../artifacts/ArtifactsContext";
import { START } from "../calls/CallCards";
import { transcribing } from "../calls/recorder";
import { TranscriptionFailure } from "../calls/TranscriptionFailure";
import { folderView } from "../domain/artifact";
import type { CallEvent, CardState } from "../domain/board";
import { callNotesPath, transcriptPath } from "../domain/callNotes";
import { PROJECT_DIR, type ProjectCall } from "../domain/projectCalls";
import { boardArtifactsAtom, boardArtifactsKey, NO_ARTIFACTS_ATOM } from "../state/artifacts";
import { setCardState } from "../state/boardCards";
import { clockAtom } from "../state/prStatus";
import { useBoardCalls } from "../calls/useProjectCalls";
import { folderArchived } from "../state/cardStates";
import { changeFileBox, fileBoxesAtom, isNoteShown, setNoteShown } from "./boardUi";
import {
  deleteScreens,
  openRecordingFile,
  recorderAtom,
  transcriptionsAtom,
} from "../calls/callAtoms";
import { callNotesRequestsAtom, notesRequestKey, requestCallNotes } from "../calls/notesRequests";
import { isLeaving } from "../calls/moveCall";
import { moveItems } from "../calls/moveMenu";
import { ROUTING_ROWS, RoutingCard } from "../calls/RoutingCard";
import type { Artifact } from "../store/artifacts";
import type { ValidBoard } from "../store/boardFiles";
import { ContextMenu } from "../ui/ContextMenu";
import type { PopMenuItem } from "../ui/MenuList";
import { ArtifactCard } from "./ArtifactCard";
import { CALL_NOTES_ROWS, CallNotesCard } from "./CallNotesCard";
import { FileBox } from "./FileBox";
import { SectionHeading } from "./SectionHeading";
import { LANE_GAP, LANE_WIDTH, notePathOf } from "./layout";
import { Tile } from "./Tile";
import { useCanvasCamera } from "./camera";

const SECTION = { width: LANE_WIDTH, height: 200 };
const HOME = { x: 0, y: 0 };
const NO_STATES: Readonly<Record<string, CardState>> = {};
const NOTICE = {
  folder: "No app opens this file here, so its folder opened.",
  missing: "This take is no longer on this PC.",
} as const;
const TAKE_FILES = ["me.wav", "them.wav", "recording.json"] as const;

/**
 * The board's files and its finished recorded calls, and the files sections they open. A folder or
 * a call opens its own section; a board file opens the viewer. A card's right-click archives it,
 * under `file:<path>`, `dir:<path>`, `take:<call>/<start>/<name>`, or the call's id. A board call's
 * menu adds its move items from `moveItems`.
 */
export function ArtifactArea({
  project,
  listed,
  calls,
}: {
  project: EnvironmentProject;
  listed: ValidBoard;
  calls: ReadonlyArray<ProjectCall>;
}) {
  const registry = useContext(RegistryContext);
  const { index, boardFiles, boardDir } = useArtifacts();
  const boardId = listed.board.id;
  const boxes = useAtomValue(fileBoxesAtom)[boardId] ?? {};
  const snapshot = useAtomValue(recorderAtom);
  const jobs = useAtomValue(transcriptionsAtom);
  const notesRequests = useAtomValue(callNotesRequestsAtom);
  const now = useAtomValue(clockAtom);
  const { projectCalls, boards, folderOf } = useBoardCalls(project.id, listed);
  const projectIndex = useAtomValue(
    !calls.some((call) => projectCalls.has(call.id))
      ? NO_ARTIFACTS_ATOM
      : boardArtifactsAtom(boardArtifactsKey(project.id, PROJECT_DIR)),
  )?.index;
  const states = listed.board.cardStates ?? NO_STATES;
  const camera = useCanvasCamera();
  const anchor = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    key: string;
    label: string;
    from: HTMLElement;
    /** The board list that Move to board… opens in place of the card's actions. */
    items?: ReadonlyArray<PopMenuItem>;
  } | null>(null);
  const [notices, setNotices] = useState<{ readonly [key: string]: string }>({});
  const files = useMemo(
    () => boardFiles.filter((file) => states[`file:${file.path}`] !== "archived"),
    [boardFiles, states],
  );
  const opened = Object.entries(boxes).flatMap(([key, box]) =>
    key !== "artifacts" && box.open === true ? [key] : [],
  );
  /**
   * A section opens on top, and the first time beside the card that opened it: to its right, else
   * its left, else shifted in, so it stays inside the visible canvas.
   */
  const show = (key: string) => (event: MouseEvent<HTMLElement>) => {
    const { k: scale } = camera.measure();
    const card = event.currentTarget.getBoundingClientRect();
    const home = anchor.current?.getBoundingClientRect() ?? card;
    const view =
      anchor.current?.closest('[data-testid="board-canvas"]')?.getBoundingClientRect() ?? card;
    const [width, height, gap] = [SECTION.width * scale, SECTION.height * scale, LANE_GAP * scale];
    const right = card.right + gap;
    const left =
      right + width <= view.right
        ? right
        : card.left - gap - width >= view.left
          ? card.left - gap - width
          : Math.max(view.left, view.right - width);
    const top = Math.max(view.top, Math.min(card.top, view.bottom - height));
    const front = Math.max(0, ...Object.values(boxes).map((box) => box.z ?? 0)) + 1;
    const beside = {
      ...SECTION,
      x: Math.round((left - home.left) / scale),
      y: Math.round((top - home.top) / scale),
    };
    void changeFileBox(registry, boardId, key, beside, (box) => ({ ...box, open: true, z: front }));
  };
  const hide = (key: string) =>
    void changeFileBox(registry, boardId, key, HOME, (box) => ({ ...box, open: false }));
  const archivable = (key: string, label: string, card: ReactNode, span = 1) => (
    <li
      key={key}
      className={span === 1 ? "min-w-0" : "col-span-full min-w-0"}
      style={span === 1 ? undefined : { gridRow: `span ${span}` }}
      onContextMenu={(event: MouseEvent<HTMLLIElement>) => {
        event.preventDefault();
        event.stopPropagation();
        // A menu opened from the keyboard has no pointer, so it opens at the card.
        const rect = event.currentTarget.getBoundingClientRect();
        const keyboard = event.clientX === 0 && event.clientY === 0;
        setMenu({
          x: keyboard ? rect.left : event.clientX,
          y: keyboard ? rect.bottom : event.clientY,
          key,
          label,
          from: event.currentTarget,
        });
      }}
    >
      {card}
    </li>
  );
  const folderCards = (folder: string) => {
    const view = folderView(files, folder);
    return [
      ...view.folders
        .filter((entry) => states[`dir:${entry.path}`] !== "archived")
        .map((entry) =>
          archivable(
            `dir:${entry.path}`,
            entry.name,
            <Tile
              icon={Folder}
              title={entry.name}
              hint={`${entry.count} ${entry.count === 1 ? "file" : "files"}`}
              onClick={show(`dir:${entry.path}`)}
            />,
          ),
        ),
      ...view.files.map((file) =>
        archivable(`file:${file.path}`, file.name, <ArtifactCard artifact={file} />),
      ),
    ];
  };
  const takesOf = (callId: string) =>
    (snapshot?.recordings ?? [])
      .filter((take) => take.callId === callId)
      .toSorted((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  const transcriptOf = (callId: string) =>
    (projectCalls.has(callId) ? projectIndex : index)?.byPath.get(transcriptPath(callId));
  const notesCard = (call: Pick<CallEvent, "id" | "title">, transcript: Artifact) => {
    const notes = index.byPath.get(callNotesPath(call.id));
    if (notes === undefined || states[`file:${notes.path}`] === "archived") return [];
    return [
      archivable(
        `file:${notes.path}`,
        "Call notes",
        <CallNotesCard
          artifact={notes}
          call={call}
          transcript={transcript}
          board={{ projectId: project.id, folder: listed.folder, boardId }}
        />,
        CALL_NOTES_ROWS,
      ),
    ];
  };
  const notesCards = (call: ProjectCall, transcript: Artifact) => {
    if (projectCalls.has(call.id)) {
      return [
        <li
          key="routing"
          className="col-span-full min-w-0"
          style={{ gridRow: `span ${ROUTING_ROWS}` }}
        >
          <RoutingCard project={project} call={call} boards={boards} now={now} />
        </li>,
        ...(call.shares ?? [])
          .filter((share) => share.board === listed.folder)
          .flatMap((share) => notesCard({ id: share.id, title: call.title }, transcript)),
      ];
    }
    const filed = notesCard(call, transcript);
    if (filed.length > 0 || index.byPath.has(callNotesPath(call.id))) {
      return filed;
    }
    const request = notesRequests[notesRequestKey(listed.folder, call.id)];
    return [
      <li key="notes" className="min-w-0">
        <Tile
          icon={NotebookPen}
          title="Write call notes"
          hint={
            request?.status === "sending"
              ? "Sending to the orchestrator"
              : request?.status === "sent"
                ? "Sent to the orchestrator"
                : request?.status === "failed"
                  ? "Failed. Press to try again."
                  : "Asks the orchestrator for notes and For you items"
          }
          onClick={() =>
            void requestCallNotes(registry, project, listed.folder, call, transcript.absolutePath)
          }
        />
      </li>,
      ...(request?.status === "failed"
        ? [
            <li
              key="notes-error"
              role="alert"
              className="col-span-full text-[11px] break-words text-red-400"
            >
              {request.message}
            </li>,
          ]
        : []),
    ];
  };
  // Between deleting the audio and the next file listing, the call has neither takes nor transcript.
  const transcribed = (callId: string) =>
    transcriptOf(callId) !== undefined ||
    jobs[callId]?.status === "running" ||
    jobs[callId]?.status === "written";
  const callCards = calls.map((call) => {
    const scope = projectCalls.has(call.id) ? "Project · " : "";
    const takes = takesOf(call.id).length;
    const where =
      call.move !== undefined
        ? " · moving"
        : takes > 0
          ? ` · ${takes} ${takes === 1 ? "take" : "takes"}`
          : transcribed(call.id)
            ? " · transcribed"
            : snapshot !== null && call.recordedAt !== undefined
              ? " · recorded on another PC"
              : "";
    return archivable(
      call.id,
      call.title,
      <Tile
        icon={Phone}
        title={call.title}
        hint={notices[call.id] ?? `${scope}${START.format(new Date(call.start))}${where}`}
        onClick={show(`call:${call.id}`)}
      />,
    );
  });
  const callFiles = (call: ProjectCall) => {
    const takes = takesOf(call.id);
    const transcript = transcriptOf(call.id);
    const job = jobs[call.id];
    const shown =
      transcript === undefined
        ? []
        : [
            ...notesCards(call, transcript),
            ...(states[`file:${transcript.path}`] === "archived"
              ? []
              : [
                  archivable(
                    `file:${transcript.path}`,
                    transcript.name,
                    <ArtifactCard artifact={transcript} />,
                  ),
                ]),
          ];
    if (takes.length === 0) {
      if (transcribed(call.id)) {
        if (snapshot?.screenCopies.includes(call.id) !== true) return shown;
        return [
          ...shown,
          <li
            key="screens"
            className="col-span-full flex items-center gap-1 text-[11px] text-faint"
          >
            <span className="min-w-0 flex-1">
              Screenshots in the board folder until the call notes are written
            </span>
            <button
              type="button"
              onClick={() => void deleteScreens(call.id)}
              className="shrink-0 rounded px-1.5 hover:bg-hover hover:text-fg"
            >
              Delete screenshots
            </button>
          </li>,
        ];
      }
      return [
        <li key="none" className="col-span-full text-[11px] text-faint">
          {snapshot !== null && call.recordedAt !== undefined
            ? "Its audio is on another PC."
            : "No audio on this PC."}
        </li>,
      ];
    }
    return [
      ...shown,
      ...(job?.status === "running"
        ? [
            <li key="transcribing" role="status" className="col-span-full text-[11px] text-faint">
              {transcribing(job)}
            </li>,
          ]
        : job?.status === "failed"
          ? [
              <li key="transcribe-error" className="col-span-full">
                <TranscriptionFailure
                  project={project}
                  folder={folderOf(call.id)}
                  callId={call.id}
                  job={job}
                />
              </li>,
            ]
          : []),
      ...takeCards(call, takes),
    ];
  };
  const takeCards = (call: CallEvent, takes: ReturnType<typeof takesOf>) =>
    takes.flatMap((take, index) =>
      TAKE_FILES.flatMap((file) => {
        const key = `take:${call.id}/${take.startedAt}/${file}`;
        if (states[key] === "archived") return [];
        return [
          archivable(
            key,
            file,
            <Tile
              icon={file === "recording.json" ? FileText : FileAudio}
              title={file}
              hint={notices[key] ?? `Take ${index + 1} · ${START.format(new Date(take.startedAt))}`}
              onClick={() =>
                void openRecordingFile({ callId: call.id, startedAt: take.startedAt, file }).then(
                  (result) =>
                    setNotices((shown) => {
                      const { [key]: _old, ...rest } = shown;
                      return result === "opened" ? rest : { ...rest, [key]: NOTICE[result] };
                    }),
                )
              }
            />,
          ),
        ];
      }),
    );
  const closeButton = (key: string) => (
    <button
      type="button"
      aria-label="Close"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={() => hide(key)}
      className="grid size-5 shrink-0 place-items-center rounded text-faint hover:bg-hover hover:text-fg"
    >
      <X className="size-3.5" aria-hidden />
    </button>
  );
  const heading = (name: string, note: string) => <SectionHeading name={name} note={note} />;
  const menuFile = menu?.key.startsWith("file:")
    ? index.byPath.get(menu.key.slice("file:".length))
    : undefined;
  const notePath = menuFile === undefined ? null : notePathOf(boardDir, menuFile.absolutePath);
  const noteShown = notePath !== null && isNoteShown(boxes, notePath);
  const menuCall = calls.find((call) => call.id === menu?.key);
  const moves =
    menu === null || menuCall === undefined
      ? []
      : moveItems({
          registry,
          project,
          listed,
          boards,
          call: menuCall,
          open: (items) => setMenu({ ...menu, label: "Move to board", items }),
          report: (failure) =>
            setNotices(({ [menuCall.id]: _old, ...rest }) =>
              failure === null ? rest : { ...rest, [menuCall.id]: failure },
            ),
        });
  const top = [...folderCards(""), ...callCards];
  const sections = opened.flatMap((key) => {
    if (key.startsWith("dir:")) {
      const path = key.slice("dir:".length);
      if (folderArchived(states, path)) return [];
      const cards = folderCards(path);
      return [{ key, title: heading(path.slice(path.lastIndexOf("/") + 1), path), cards }];
    }
    const call = calls.find((entry) => key === `call:${entry.id}`);
    if (call === undefined) return [];
    const title = heading(call.title, START.format(new Date(call.start)));
    return [{ key, title, cards: callFiles(call) }];
  });
  return (
    <div ref={anchor} className="relative flex self-stretch">
      <FileBox
        boardId={boardId}
        boxKey="artifacts"
        place="row"
        label="Artifacts"
        fallback={HOME}
        title={heading("Artifacts", String(top.length))}
      >
        {top.length === 0 ? <li className="text-[11px] text-faint">No artifacts yet.</li> : top}
      </FileBox>
      {sections.map((section) => (
        <FileBox
          key={section.key}
          boardId={boardId}
          boxKey={section.key}
          place="free"
          fallback={{ ...SECTION, ...HOME }}
          title={section.title}
          actions={closeButton(section.key)}
        >
          {section.cards.length === 0 ? (
            <li className="text-[11px] text-faint">Nothing here.</li>
          ) : (
            section.cards
          )}
        </FileBox>
      ))}
      {menu !== null && (
        <ContextMenu
          at={menu}
          label={menu.items === undefined ? `${menu.label} actions` : menu.label}
          items={
            menu.items ??
            (menuCall !== undefined && isLeaving(menuCall, listed.folder)
              ? moves
              : [
                  ...(notePath === null
                    ? []
                    : [
                        {
                          label: noteShown ? "Remove from board" : "Show on board",
                          onSelect: () =>
                            void setNoteShown(registry, boardId, notePath, !noteShown),
                        },
                      ]),
                  ...moves,
                  {
                    label: "Archive",
                    onSelect: () => {
                      // The archived card leaves, so focus moves to the next card in its box, or the box's header.
                      const next =
                        menu.from.nextElementSibling?.querySelector("button") ??
                        menu.from.closest("section")?.querySelector("header");
                      next?.focus();
                      void setCardState(
                        registry,
                        project,
                        folderOf(menu.key),
                        menu.key,
                        "archived",
                      );
                    },
                  },
                ])
          }
          onClose={() => {
            // Escape or a pick leaves focus in the closing menu, so it goes back to the card's button.
            const inMenu = document.activeElement?.closest('[role="menu"]') != null;
            // Move to board… replaces this menu with the board list, which this close must keep.
            setMenu((open) => (open === menu ? null : open));
            if (inMenu) menu.from.querySelector("button")?.focus();
          }}
        />
      )}
    </div>
  );
}
