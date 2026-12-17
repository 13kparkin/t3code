import { type Board, parseBoard, serializeBoard } from "@agent-board/app/domain/board";
import {
  MAX_BUILDER_CAP,
  MAX_CLOUD_BUILDER_CAP,
  parseBuilderCap,
} from "@agent-board/app/domain/builderCap";
import * as Result from "effect/Result";

export const NEEDS_CLAUDE = "Needs a Claude orchestrator";

/** RemoteTrigger is a Claude Code tool, so only a Claude orchestrator can start cloud runs. Null until the orchestrator's thread loads. */
export const notClaude = (driver: string | null) => driver !== null && driver !== "claudeAgent";

export type BuilderFields = Partial<Pick<Board, "preferCloud" | "cloudBuilderCap" | "builderCap">>;

export interface BoardFileIo {
  /** The text of `board.json`, or null when it is missing. */
  readonly read: () => Promise<string | null>;
  readonly write: (contents: string) => Promise<void>;
}

const CAPS = [
  ["builderCap", MAX_BUILDER_CAP],
  ["cloudBuilderCap", MAX_CLOUD_BUILDER_CAP],
] as const;

/**
 * Saves the switch or a cap into `board.json`, keeping every other field. `change` sees the board as
 * just read, so a stepper adds to the saved cap, not to a screen that has not refreshed. Resolves to
 * the failure text, or null once saved.
 */
export async function updateBuilders(
  io: BoardFileIo,
  change: (board: Board) => BuilderFields,
): Promise<string | null> {
  try {
    const parsed = parseBoard((await io.read()) ?? "");
    if (Result.isFailure(parsed)) return parsed.failure.message;
    const fields = change(parsed.success);
    for (const [name, max] of CAPS) {
      const cap = fields[name];
      if (cap !== undefined && parseBuilderCap(String(cap), max) === null) {
        return `The cap is a whole number from 1 to ${max}.`;
      }
    }
    await io.write(serializeBoard({ ...parsed.success, ...fields }));
    return null;
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  }
}
