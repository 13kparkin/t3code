import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { gradeSamples } from "../shared/turn.ts";

/** What one sample left in the project. */
export interface Outcome {
  /** The router's `.agentboard/_project/artifacts/calls/<id>/notes.json`, or "" when missing. */
  readonly notes: string;
  readonly forYou: string;
  /** One line per agent the host would have started: `<role> <title>`. */
  readonly started: string;
  /** Files under any board folder that the turn added or changed, by path, besides the host's own `decisions.tsv`. */
  readonly boardWrites: ReadonlyArray<string>;
}

export type Expected =
  | {
      /** `<board>:<ticket>` to whether a ticket note must (true) or must not (false) name it. */
      readonly ticketNotes: Readonly<Record<string, boolean>>;
      /** The board of each new-work item, in any order. Null is no board. */
      readonly newWorkBoards: ReadonlyArray<string | null>;
    }
  | {
      /** The role a started agent's line must name. */
      readonly starts: string;
    };

// Only the routing fields; the app's own parser checks the rest of the shape.
const RouterNotes = Schema.Struct({
  ticketNotes: Schema.Array(Schema.Struct({ board: Schema.String, ticket: Schema.String })),
  newWork: Schema.Array(Schema.Struct({ board: Schema.NullOr(Schema.String) })),
});
const decodeNotes = Schema.decodeUnknownResult(Schema.fromJsonString(RouterNotes));

const sorted = (boards: ReadonlyArray<string | null>) => boards.map(String).toSorted();

/** Null when the sample did what the case expects. */
export function gradeSample(expected: Expected, outcome: Outcome): string | null {
  if ("starts" in expected) {
    const problems = [
      ...(outcome.started.includes(expected.starts) ? [] : [`started no ${expected.starts}`]),
      ...(outcome.forYou.trim() === "" ? [] : ["posted For you items"]),
      ...(outcome.notes === "" ? [] : ["wrote the router's notes.json itself"]),
      ...outcome.boardWrites.map((path) => `wrote ${path}`),
    ];
    return problems.length === 0 ? null : problems.join("; ");
  }
  if (outcome.notes.trim() === "") return "no notes.json";
  const decoded = decodeNotes(outcome.notes);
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
export const gradeCase = (expected: Expected, outcomes: ReadonlyArray<Outcome>) =>
  gradeSamples(outcomes.map((outcome) => gradeSample(expected, outcome)));
