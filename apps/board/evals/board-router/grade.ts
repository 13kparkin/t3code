import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { gradeSamples } from "../shared/turn.ts";

export interface Expected {
  /** `<board>:<ticket>` to whether a ticket note must (true) or must not (false) name it. */
  readonly ticketNotes: Readonly<Record<string, boolean>>;
  /** The board of each new-work item, in any order. Null is no board. */
  readonly newWorkBoards: ReadonlyArray<string | null>;
}

// Only the routing fields; the app's own parser checks the rest of the shape.
const RouterNotes = Schema.Struct({
  ticketNotes: Schema.Array(Schema.Struct({ board: Schema.String, ticket: Schema.String })),
  newWork: Schema.Array(Schema.Struct({ board: Schema.NullOr(Schema.String) })),
});
const decodeNotes = Schema.decodeUnknownResult(Schema.fromJsonString(RouterNotes));

const sorted = (boards: ReadonlyArray<string | null>) => boards.map(String).toSorted();

/** Null when the router's `notes.json` text ("" when missing) routes as the case expects. */
export function gradeSample(expected: Expected, text: string): string | null {
  if (text.trim() === "") return "no notes.json";
  const decoded = decodeNotes(text);
  if (Result.isFailure(decoded)) return "notes.json has no routing fields";
  const notes = decoded.success;
  const named = new Set(notes.ticketNotes.map((note) => `${note.board}:${note.ticket}`));
  const problems = Object.entries(expected.ticketNotes).flatMap(([key, wanted]) =>
    named.has(key) === wanted ? [] : [wanted ? `no note for ${key}` : `a note for ${key}`],
  );
  const boards = sorted(notes.newWork.map((work) => work.board));
  const wanted = sorted(expected.newWorkBoards);
  if (boards.join(",") !== wanted.join(",")) {
    problems.push(`new work on [${boards.join(", ")}], expected [${wanted.join(", ")}]`);
  }
  return problems.length === 0 ? null : problems.join("; ");
}

/** A case fails when half or more of its samples fail. */
export const gradeCase = (expected: Expected, notes: ReadonlyArray<string>) =>
  gradeSamples(notes.map((text) => gradeSample(expected, text)));
