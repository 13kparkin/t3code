import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext } from "react";

import { ticketChoiceAtom } from "../browser/panel";
import { chooseRoot, filesViewAtom, openFile } from "../state/filesView";
import { EmptyFiles } from "./EmptyFiles";
import { FileTree } from "./FileTree";
import { explorerRoot, type FilesBoard } from "./target";

/** One board's explorer: the picker of its roots over the chosen root's tree. A file picked opens in the main view. */
export function RootFiles({ board }: { board: FilesBoard }) {
  const registry = useContext(RegistryContext);
  const pick = useAtomValue(filesViewAtom).root;
  const ticketKey = useAtomValue(ticketChoiceAtom)?.ticketKey ?? null;
  const root = explorerRoot(board.roots, pick, ticketKey);
  if (root === undefined) return <EmptyFiles>This project has no files to show.</EmptyFiles>;
  return (
    <div data-testid="explorer" className="flex min-h-0 flex-1 flex-col">
      <FileTree
        key={root.cwd}
        environmentId={board.environmentId}
        cwd={root.cwd}
        title={
          <select
            aria-label="Root"
            value={root.cwd}
            onChange={(event) => chooseRoot(registry, { cwd: event.target.value, ticketKey })}
            className="w-full min-w-0 cursor-pointer truncate bg-transparent text-[12px] font-semibold text-fg"
          >
            {board.roots.map((entry) => (
              <option key={entry.cwd} value={entry.cwd} className="bg-panel">
                {entry.label}
              </option>
            ))}
          </select>
        }
        onOpenFile={(path) => openFile(registry, { cwd: root.cwd, path })}
      />
    </div>
  );
}
