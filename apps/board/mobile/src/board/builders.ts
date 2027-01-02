import {
  type Board,
  buildersMessage,
  parseBoardForLoad,
  serializeBoard,
} from "@agent-board/app/domain/board";
import {
  MAX_BUILDER_CAP,
  MAX_CLOUD_BUILDER_CAP,
  parseBuilderCap,
} from "@agent-board/app/domain/builderCap";
import { withRuns } from "@agent-board/app/domain/roleRegistry";

export type BuilderFields = Partial<
  Pick<Board, "preferCloud" | "supervisors" | "cloudBuilderCap" | "builderCap">
>;

export interface BoardFileIo {
  /** The text of `board.json`, or null when it is missing. */
  readonly read: () => Promise<string | null>;
  readonly write: (contents: string) => Promise<void>;
  /** The text of the board's `roles/registry.md`, or null when it is missing. */
  readonly readRegistry: () => Promise<string | null>;
  readonly writeRegistry: (contents: string) => Promise<void>;
  /** Writes supervisor rules, role, and bin scripts before notifying the orchestrator. */
  readonly syncSupervisorFiles?: () => Promise<void>;
  /** Re-renders `roles/registry.md` with or without the `supervisor` row. */
  readonly rewriteRegistry?: (saved: Board) => Promise<void>;
  /** Absolute path to the board folder on the host, used for the supervisor-rules pointer. */
  readonly boardDir?: string;
  /** The engine's driver by provider instance id, or null until its providers load. */
  readonly drivers: Readonly<Record<string, string>> | null;
  /** Messages the orchestrator's thread as the user. Resolves to the failure text, or null once sent. */
  readonly tell: (threadId: string, text: string) => Promise<string | null>;
}

const CAPS = [
  ["builderCap", MAX_BUILDER_CAP],
  ["cloudBuilderCap", MAX_CLOUD_BUILDER_CAP],
] as const;

/**
 * Saves the switch or a cap into `board.json`, keeping every other valid field. `change` sees the board as
 * just read, so a stepper adds to the saved cap, not to a screen that has not refreshed. A new
 * switch also writes supervisor files (when turning on) and updates `roles/registry.md`, then tells
 * the orchestrator. Resolves to the failure text, or null once saved and told.
 */
export async function updateBuilders(
  io: BoardFileIo,
  change: (board: Board) => BuilderFields,
): Promise<string | null> {
  try {
    const loaded = parseBoardForLoad((await io.read()) ?? "");
    if (!loaded.ok) return loaded.issue.message;
    const fields = change(loaded.board);
    for (const [name, max] of CAPS) {
      const cap = fields[name];
      if (cap !== undefined && parseBuilderCap(String(cap), max) === null) {
        return `The cap is a whole number from 1 to ${max}.`;
      }
    }
    const { drivers } = io;
    const needsRegistry = fields.preferCloud !== undefined || fields.supervisors !== undefined;
    if (needsRegistry && drivers === null) {
      return "The engine's providers have not loaded yet. Try again in a moment.";
    }
    const saved = { ...loaded.board, ...fields };
    await io.write(serializeBoard(saved));
    if (fields.supervisors === true && io.syncSupervisorFiles !== undefined) {
      await io.syncSupervisorFiles();
    }
    if (fields.supervisors !== undefined && io.rewriteRegistry !== undefined) {
      await io.rewriteRegistry(saved);
    } else if (fields.preferCloud !== undefined && drivers !== null) {
      const text = await io.readRegistry();
      if (text !== null) {
        await io.writeRegistry(withRuns(text, fields.preferCloud === true, drivers));
      }
    }
    const threadId = saved.orchestratorThreadId;
    if (threadId === null) return null;
    let told: string | null;
    try {
      told = await io.tell(threadId, buildersMessage(saved, io.boardDir));
    } catch (failure) {
      told = failure instanceof Error ? failure.message : String(failure);
    }
    return told === null ? null : `Saved, but the orchestrator was not told: ${told}`;
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  }
}
