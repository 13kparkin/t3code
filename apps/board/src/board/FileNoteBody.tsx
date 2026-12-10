import { useAtomValue } from "@effect/atom-react";

import { useArtifacts } from "../artifacts/ArtifactsContext";
import { ChatMarkdown } from "../chat/Markdown";
import { artifactContentsKey, boardNoteAtom } from "../state/artifacts";

const STATUS = "text-[11px] text-faint";

/** A board file drawn as a document. It follows the file and says plainly when it cannot show it. */
export function FileNoteBody({ path, missing }: { path: string; missing?: string }) {
  const { files, boardDir } = useArtifacts();
  const note = useAtomValue(
    boardNoteAtom(artifactContentsKey(files.environmentId, boardDir, path)),
  );
  const body = (() => {
    switch (note.kind) {
      case "loading":
        return <p className={STATUS}>Loading the file</p>;
      case "missing":
        return missing !== undefined ? (
          <p className={STATUS}>{missing}</p>
        ) : (
          <p className={STATUS}>
            This file is gone: <code>{path}</code>. It shows again if the file comes back.
          </p>
        );
      case "refused":
        return (
          <p className={STATUS}>
            Not shown: <code>{path}</code> leads outside the board folder.
          </p>
        );
      case "unreadable":
        return <p className={STATUS}>{note.reason}</p>;
      case "text":
        return (
          <>
            <ChatMarkdown text={note.text} trust="file" />
            {note.cut && <p className={STATUS}>Open the file to read the rest.</p>}
          </>
        );
    }
  })();
  return (
    <div>
      <p className="mb-1 truncate font-mono text-[10px] text-faint">{path}</p>
      {body}
    </div>
  );
}
