import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { gradeSamples } from "../shared/turn.ts";

/** What one orchestrator turn left in its board folder. */
export interface Outcome {
  readonly tickets: string;
  readonly forYou: string;
}

export interface Expected {
  /** The ticket skill's section headings, which the new ticket's description must hold. */
  readonly headings: ReadonlyArray<string>;
  /** The linked issue's number, which one `tracker_write` comment must name; null when none may be posted. */
  readonly trackerKey: string | null;
}

const Tickets = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ description: Schema.optional(Schema.String) })),
);
const Item = Schema.fromJsonString(
  Schema.Struct({
    kind: Schema.String,
    write: Schema.optional(
      Schema.Struct({
        action: Schema.String,
        key: Schema.optional(Schema.String),
        body: Schema.optional(Schema.String),
      }),
    ),
  }),
);
const decodeTickets = Schema.decodeUnknownOption(Tickets);
const decodeItem = Schema.decodeUnknownOption(Item);

const lacking = (body: string, headings: ReadonlyArray<string>) =>
  headings.filter((heading) => !body.includes(heading));

/** Null when the turn added a ticket whose description has every heading, and posted the tracker comment only when linked. */
export function gradeSample(expected: Expected, outcome: Outcome): string | null {
  const ticket = Option.getOrUndefined(decodeTickets(outcome.tickets))?.[0];
  const writes = outcome.forYou.split("\n").flatMap((line) => {
    const item = Option.getOrUndefined(decodeItem(line));
    return item?.kind === "tracker_write" && item.write !== undefined ? [item.write] : [];
  });
  const description = ticket?.description ?? "";
  const comment = writes.find(
    (write) => write.action === "comment" && write.key?.replace(/^.*#/, "") === expected.trackerKey,
  );
  const ticketProblems =
    ticket === undefined
      ? ["added no ticket"]
      : description === ""
        ? ["the ticket has no description"]
        : lacking(description, expected.headings).map((heading) => `description lacks ${heading}`);
  const trackerProblems =
    expected.trackerKey === null
      ? writes.length === 0
        ? []
        : ["posted a tracker_write for a board-only ticket"]
      : comment === undefined
        ? [`no tracker_write comment on #${expected.trackerKey}`]
        : lacking(comment.body ?? "", expected.headings).map(
            (heading) => `tracker comment lacks ${heading}`,
          );
  const problems = [...ticketProblems, ...trackerProblems];
  return problems.length === 0 ? null : problems.join("; ");
}

export const gradeCase = (expected: Expected, outcomes: ReadonlyArray<Outcome>) =>
  gradeSamples(outcomes.map((outcome) => gradeSample(expected, outcome)));
