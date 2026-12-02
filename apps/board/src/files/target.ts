import type { EnvironmentId } from "@t3tools/contracts";

import type { FileRef, RootPick } from "../state/filesView";

/** A place the file view browses: the project, or a ticket's worktree. */
export interface FilesRoot {
  /** The folder the engine lists inside, which is the `cwd` of every call. */
  readonly cwd: string;
  readonly label: string;
  /** The ticket whose worktree this is, or null for the project. */
  readonly ticketKey: string | null;
  /** The branch a ticket worktree's work is compared against, from `tickets.json`. Null compares against the default branch. */
  readonly base: string | null;
}

export interface TicketWorktree {
  readonly path: string;
  /** Read from git or a builder's thread, because the ticket records no `worktreePath`. */
  readonly found: boolean;
}

export const recordedWorktree = (ticket: {
  readonly worktreePath?: string | null;
}): TicketWorktree | null => {
  const path = trimSlashes(ticket.worktreePath ?? "");
  return path === "" ? null : { path, found: false };
};

export const worktreeTitle = (ticketKey: string, { found }: TicketWorktree) =>
  `${ticketKey} worktree${found ? " (found, not recorded)" : ""}`;

/** The roots of a board, the project first and then each ticket worktree once. */
export function boardRoots<
  T extends {
    readonly key: string;
    readonly worktreePath?: string | null;
    readonly base?: string | null;
  },
>(
  project: { readonly title: string; readonly workspaceRoot: string },
  tickets: ReadonlyArray<T>,
  worktreeOf: (ticket: T) => TicketWorktree | null | undefined = recordedWorktree,
): ReadonlyArray<FilesRoot> {
  const roots: FilesRoot[] = [
    { cwd: trimSlashes(project.workspaceRoot), label: project.title, ticketKey: null, base: null },
  ];
  for (const ticket of tickets) {
    const worktree = worktreeOf(ticket);
    if (worktree != null) {
      roots.push({
        cwd: worktree.path,
        label: worktreeTitle(ticket.key, worktree),
        ticketKey: ticket.key,
        base: ticket.base ?? null,
      });
    }
  }
  return roots;
}

/**
 * The root the explorer shows. Another ticket chosen since the last pick shows its worktree when it
 * has one. Otherwise the pick stays, or the project shows.
 */
export function explorerRoot(
  roots: ReadonlyArray<FilesRoot>,
  pick: RootPick | null,
  ticketKey: string | null,
): FilesRoot | undefined {
  const picked = roots.find((root) => root.cwd === pick?.cwd);
  // A pick from another board holds that board's ticket key, which can match a ticket here.
  const ticketRoot =
    ticketKey === null || (picked !== undefined && ticketKey === pick?.ticketKey)
      ? undefined
      : roots.find((root) => root.ticketKey === ticketKey);
  return ticketRoot ?? picked ?? roots[0];
}

/** A folder as the engine takes it, without a trailing slash, which is what a root's `cwd` is. */
export const trimSlashes = (path: string) => path.replace(/\/+$/, "");

/** What the file view needs to know about the board it browses. */
export interface FilesBoard {
  readonly environmentId: EnvironmentId;
  readonly mediaThreadId: string;
  /** The project first, then the ticket worktrees. */
  readonly roots: ReadonlyArray<FilesRoot>;
}

/** One file, addressed the way the engine takes it: a path relative to the root it was listed under. */
export interface FileTarget {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly path: string;
  /** The thread a media URL is minted under. */
  readonly mediaThreadId: string;
  /** The line a text file opens at, which the file view scrolls to and marks. */
  readonly line?: number;
}

export const absolutePathOf = (target: Pick<FileTarget, "cwd" | "path">) =>
  `${trimSlashes(target.cwd)}/${target.path}`;

export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/**
 * The root and relative path of an absolute path on the engine's host, from the first root that
 * holds it. Null when no root does.
 */
export function locate(
  roots: ReadonlyArray<FilesRoot>,
  absolutePath: string,
): { readonly root: FilesRoot; readonly path: string } | null {
  if (absolutePath.split("/").includes("..")) return null;
  const root = roots.find((candidate) => absolutePath.startsWith(`${candidate.cwd}/`));
  return root === undefined ? null : { root, path: absolutePath.slice(root.cwd.length + 1) };
}

export const fileTarget = (board: FilesBoard, { cwd, path, line }: FileRef): FileTarget => ({
  environmentId: board.environmentId,
  cwd,
  path,
  mediaThreadId: board.mediaThreadId,
  ...(line === undefined ? {} : { line }),
});
