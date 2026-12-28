import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Camera, MessageSquarePlus, PictureInPicture2 } from "lucide-react";
import { useContext, useRef, useState } from "react";

import { Notice } from "../artifacts/Notice";
import { projectBoardsAtom } from "../state/boards";
import { useThreadFamily } from "../state/family";
import { AgentStream } from "./AgentStream";
import { AnnotationOverlay } from "./AnnotationOverlay";
import { setMiniPlayerOpen } from "./browserControls";
import { browserAtom, selectAgentTab } from "./browserTabs";
import { sendCanvasScreenshotToChat } from "./captureCanvas";
import { iconButton } from "./styles";
import { ThreadTabs } from "./ThreadTabs";
import { Tooltip } from "../ui/Tooltip";

/** The browser tabs held by the board's orchestrator and every agent under it, and the picked tab's live view. */
export function BoardAgentTabs({
  environmentId,
  projectId,
  folder,
}: {
  environmentId: EnvironmentId;
  projectId: string;
  folder: string;
}) {
  const registry = useContext(RegistryContext);
  const selected = useAtomValue(browserAtom).agentTab;
  const boards = useAtomValue(projectBoardsAtom(projectId));
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [annotating, setAnnotating] = useState(false);
  const [captureNote, setCaptureNote] = useState<string | null>(null);
  const listed =
    boards.status === "ready"
      ? boards.boards.find((entry) => entry.ok && entry.folder === folder)
      : undefined;
  const orchestrator = listed?.ok ? listed.board.orchestratorThreadId : null;
  const family = useThreadFamily(environmentId, orchestrator);
  if (boards.status !== "ready") return <Notice>Loading the board</Notice>;
  if (orchestrator === null) return <Notice>This board has no agents yet.</Notice>;
  const titles = new Map<string, string>([[orchestrator, "Orchestrator"]]);
  for (const row of family) titles.set(row.id, row.title);
  return (
    <>
      <div
        role="group"
        aria-label="Agent tabs"
        className="max-h-[40%] shrink-0 overflow-y-auto border-b border-line p-1.5"
      >
        {[...titles].map(([threadId, title]) => (
          <ThreadTabs
            key={threadId}
            threadId={threadId}
            title={title}
            selected={selected}
            onSelect={(target) => selectAgentTab(registry, target)}
          />
        ))}
      </div>
      {selected === null ? (
        <Notice>Pick an agent tab to watch it.</Notice>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-end gap-1 border-b border-line px-2 py-1">
            {captureNote !== null && (
              <span className="mr-auto text-[11px] text-muted">{captureNote}</span>
            )}
            <Tooltip text="Annotate page for chat" side="bottom">
              <button
                type="button"
                aria-label="Annotate page for chat"
                aria-pressed={annotating}
                onClick={() => setAnnotating((open) => !open)}
                className={`${iconButton} ${annotating ? "bg-hover text-fg" : ""}`}
              >
                <MessageSquarePlus className="size-3.5" />
              </button>
            </Tooltip>
            <Tooltip text="Screenshot to chat" side="bottom">
              <button
                type="button"
                aria-label="Screenshot to chat"
                onClick={() =>
                  void sendCanvasScreenshotToChat(canvasRef.current).then((ok) =>
                    setCaptureNote(
                      ok
                        ? "Screenshot attached to chat."
                        : "Open chat composer to attach screenshot.",
                    ),
                  )
                }
                className={iconButton}
              >
                <Camera className="size-3.5" />
              </button>
            </Tooltip>
            <Tooltip text="Pop out mini-player" side="bottom">
              <button
                type="button"
                aria-label="Pop out mini-player"
                onClick={() => setMiniPlayerOpen(registry, true)}
                className={iconButton}
              >
                <PictureInPicture2 className="size-3.5" />
              </button>
            </Tooltip>
          </div>
          <div className="relative flex min-h-0 flex-1 flex-col">
            <AgentStream
              key={`${selected.threadId}/${selected.tabId}`}
              environmentId={environmentId}
              target={selected}
              onCanvasReady={(canvas) => {
                canvasRef.current = canvas;
              }}
            />
            {annotating && (
              <AnnotationOverlay
                threadId={selected.threadId}
                tabId={selected.tabId}
                onDone={() => setAnnotating(false)}
              />
            )}
          </div>
        </div>
      )}
    </>
  );
}
