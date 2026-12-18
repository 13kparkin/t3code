import {
  type Board,
  buildersMessage,
  parseBoard,
  serializeBoard,
} from "@agent-board/app/domain/board";
import {
  MAX_BUILDER_CAP,
  MAX_CLOUD_BUILDER_CAP,
  parseBuilderCap,
} from "@agent-board/app/domain/builderCap";
import { withRuns } from "@agent-board/app/domain/roleRegistry";
import * as Result from "effect/Result";

export const NEEDS_CLAUDE = "Needs a Claude orchestrator";

/** RemoteTrigger is a Claude Code tool, so only a Claude orchestrator can start cloud runs. Null until the orchestrator's thread loads. */
export const notClaude = (driver: string | null) => driver !== null && driver !== "claudeAgent";

export type BuilderFields = Partial<Pick<Board, "preferCloud" | "cloudBuilderCap" | "builderCap">>;

export interface BoardFileIo {
  /** The text of `board.json`, or null when it is missing. */
  readonly read: () => Promise<string | null>;
  readonly write: (contents: string) => Promise<void>;
  /** The text of the board's `roles/registry.md`, or null when it is missing. */
  readonly readRegistry: () => Promise<string | null>;
  readonly writeRegistry: (contents: string) => Promise<void>;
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
 * Saves the switch or a cap into `board.json`, keeping every other field. `change` sees the board as
 * just read, so a stepper adds to the saved cap, not to a screen that has not refreshed. A new
 * switch also sets the registry's `Runs` column, and the orchestrator, if the board has one, is told.
 * Resolves to the failure text, or null once saved and told.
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
    const { drivers } = io;
    const runs = fields.preferCloud !== undefined;
    if (runs && drivers === null)
      return "The engine's providers have not loaded yet. Try again in a moment.";
    const saved = { ...parsed.success, ...fields };
    await io.write(serializeBoard(saved));
    if (runs && drivers !== null) {
      const text = await io.readRegistry();
      if (text !== null)
        await io.writeRegistry(withRuns(text, fields.preferCloud === true, drivers));
    }
    const threadId = saved.orchestratorThreadId;
    if (threadId === null) return null;
    let told: string | null;
    try {
      told = await io.tell(threadId, buildersMessage(saved));
    } catch (failure) {
      told = failure instanceof Error ? failure.message : String(failure);
    }
    return told === null ? null : `Saved, but the orchestrator was not told: ${told}`;
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  }
}
