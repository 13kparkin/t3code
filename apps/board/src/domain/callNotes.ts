import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

const Line = (max: number) => Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(max));

// A note is at most 400 so the call title fits beside it in a 500-character text block.
export const TicketNote = Schema.Struct({ ticket: Line(40), text: Line(400) });
export const NewWork = Schema.Struct({ title: Line(80), why: Line(300) });

/** What the `call-notes` agent writes to `artifacts/calls/<callId>/notes.json`. */
export const CallNotes = Schema.Struct({
  callId: Line(64),
  asOf: Line(64),
  summary: Line(500),
  decisions: Schema.Array(Line(160)).check(Schema.isMaxLength(12)),
  actions: Schema.Array(
    Schema.Struct({ text: Line(160), who: Schema.Literals(["me", "them"]) }),
  ).check(Schema.isMaxLength(12)),
  // Each attached note keeps an additions.json item, and that file holds 12 for the whole board.
  ticketNotes: Schema.Array(TicketNote).check(Schema.isMaxLength(4)),
  newWork: Schema.Array(NewWork).check(Schema.isMaxLength(6)),
});
export type CallNotes = typeof CallNotes.Type;

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1();

/** Decodes a JSON file's text, naming each field that breaks the shape. */
export const fileParser = <S extends Schema.Top & { readonly DecodingServices: never }>(
  name: string,
  schema: S,
) => {
  const decode = Schema.decodeUnknownResult(Schema.fromJsonString(schema));
  return (text: string): Result.Result<S["Type"], string> =>
    Result.mapError(
      decode(text, { errors: "all" }),
      (error) =>
        `${name} is invalid: ${formatIssues(error.issue)
          .issues.map((issue) => `${issue.path?.join(".") || "(file)"} ${issue.message}`)
          .join("; ")}`,
    );
};

export const parseCallNotes = fileParser("notes.json", CallNotes);

/** Relative to the board folder. */
export const transcriptPath = (callId: string) => `artifacts/calls/${callId}/transcript.md`;

/** Relative to the board folder. */
export const callNotesPath = (callId: string) => `artifacts/calls/${callId}/notes.json`;

/** How the app's message to the orchestrator starts, which the brief names. */
const CALL_NOTES_MESSAGE = "Call notes:";

export const callNotesMessage = (input: {
  readonly callId: string;
  readonly title: string;
  readonly projectCall?: string | undefined;
  readonly transcript: string;
  readonly notes: string;
}) =>
  [
    `${CALL_NOTES_MESSAGE} call \`${input.callId}\`, ${input.title}.`,
    ...(input.projectCall === undefined ? [] : [`Project call: \`${input.projectCall}\``]),
    `Transcript: \`${input.transcript}\``,
    `Notes: \`${input.notes}\``,
  ].join("\n");

/** How the app's message about a moved call starts, which the brief names. */
const CALL_MOVED_MESSAGE = "Call moved:";

/** Tells the source board's orchestrator to withdraw what it filed from a call that moved away. */
export const callMovedMessage = (input: {
  readonly callId: string;
  readonly title: string;
  readonly to: { readonly folder: string; readonly name: string };
  readonly notesTaken: string | null;
}) =>
  [
    `${CALL_MOVED_MESSAGE} call \`${input.callId}\`, ${input.title}.`,
    `To board: \`${input.to.folder}\` (${input.to.name})`,
    ...(input.notesTaken === null ? [] : [`Notes taken here: \`${input.notesTaken}\``]),
  ].join("\n");

export const callNotesForYouId = (callId: string, ticket: string) =>
  `call-${callId.slice(0, 8)}-${ticket}`.toLowerCase();

export const WHO = { me: "Me", them: "Them" } as const;

const section = (heading: string, lines: ReadonlyArray<string>) =>
  lines.length === 0 ? [] : [`## ${heading}`, "", ...lines.map((line) => `- ${line}`), ""];

export const callNotesMarkdown = (title: string, notes: CallNotes): string =>
  [
    `# ${title} call notes`,
    "",
    notes.summary,
    "",
    ...section("Decisions", notes.decisions),
    ...section(
      "Actions",
      notes.actions.map((action) => `${WHO[action.who]}: ${action.text}`),
    ),
    ...section(
      "Ticket notes",
      notes.ticketNotes.map((note) => `${note.ticket}: ${note.text}`),
    ),
    ...section(
      "New work",
      notes.newWork.map((work) => `${work.title}: ${work.why}`),
    ),
  ].join("\n");
