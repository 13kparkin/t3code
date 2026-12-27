import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { BOARDS_DIR, CallEvent, CardState, Folder, Instant, Text } from "./board";
import {
  CallNotes,
  callNotesPath,
  NewWork,
  fileParser,
  parseCallNotes,
  TicketNote,
  transcriptPath,
} from "./callNotes";
import { ReviewTemplate } from "./reviewTemplate";

/** The project's folder under `.agentboard`. Board slugs are [a-z0-9-] and listBoards skips folders with no board.json, so no board can take it. */
export const PROJECT_DIR = "_project";
/** Relative to the project. Only the app writes it. */
export const PROJECT_FILE = `${BOARDS_DIR}/${PROJECT_DIR}/project.json`;

const ItemRef = Schema.Struct({
  list: Schema.Literals(["ticketNotes", "newWork"]),
  index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
/** One entry of the router's `notes.json`, by list and index. The router writes that file once. */
export type ItemRef = typeof ItemRef.Type;

/** One delivery of part of a project call to one board. The board sees `id` as the call id. */
const Share = Schema.Struct({ id: Text, board: Folder, items: Schema.Array(ItemRef), at: Instant });
export type Share = typeof Share.Type;

const ProjectCall = Schema.Struct({
  ...CallEvent.fields,
  /** Set when the app asked an orchestrator to route the call. */
  routing: Schema.optionalKey(Schema.Struct({ host: Folder, askedAt: Instant })),
  /** In the order sent. Absent until the call is routed; an item's board is the newest share that holds it. */
  shares: Schema.optionalKey(Schema.Array(Share)),
});
export type ProjectCall = typeof ProjectCall.Type;

/** `.agentboard/_project/project.json`. Done and archived states live here, so every board shows the same. */
const ProjectStore = Schema.Struct({
  calls: Schema.Array(ProjectCall),
  cardStates: Schema.optionalKey(Schema.Record(Text, CardState)),
  reviewTemplates: Schema.optionalKey(Schema.Array(ReviewTemplate)),
});
export type ProjectStore = typeof ProjectStore.Type;

export const EMPTY_PROJECT: ProjectStore = { calls: [] };

const parseStore = fileParser("project.json", ProjectStore);

/** A missing file is an empty store. */
export const parseProjectStore = (text: string | null): Result.Result<ProjectStore, string> =>
  text === null ? Result.succeed(EMPTY_PROJECT) : parseStore(text);

export const serializeProjectStore = (store: ProjectStore) => `${JSON.stringify(store, null, 2)}\n`;

/** What the `call-router` agent writes: the call's notes, with a board on every ticket note and new-work item. */
const ProjectCallNotes = Schema.Struct({
  ...CallNotes.fields,
  ticketNotes: Schema.Array(Schema.Struct({ board: Folder, ...TicketNote.fields })),
  newWork: Schema.Array(Schema.Struct({ board: Schema.NullOr(Folder), ...NewWork.fields })),
});
export type ProjectCallNotes = typeof ProjectCallNotes.Type;

const itemsOf = (notes: ProjectCallNotes) => [
  ...notes.ticketNotes.map((note, index) => ({
    ref: { list: "ticketNotes" as const, index },
    board: note.board,
  })),
  ...notes.newWork.map((work, index) => ({
    ref: { list: "newWork" as const, index },
    board: work.board,
  })),
];

/** One board's part of the notes, as a plain `CallNotes` the board files as its own call. */
export const shareNotes = (
  notes: ProjectCallNotes,
  shareId: string,
  items: ReadonlyArray<ItemRef>,
): CallNotes => ({
  callId: shareId,
  asOf: notes.asOf,
  summary: notes.summary,
  decisions: notes.decisions,
  actions: notes.actions,
  ticketNotes: items.flatMap((item) => {
    const note = item.list === "ticketNotes" ? notes.ticketNotes[item.index] : undefined;
    return note === undefined ? [] : [{ ticket: note.ticket, text: note.text }];
  }),
  newWork: items.flatMap((item) => {
    const work = item.list === "newWork" ? notes.newWork[item.index] : undefined;
    return work === undefined ? [] : [{ title: work.title, why: work.why }];
  }),
});

const parseShape = fileParser("notes.json", ProjectCallNotes);

/** Each board's items, No board's too, must fit one `CallNotes`, so the board-call limits hold per board. */
export function parseProjectCallNotes(text: string): Result.Result<ProjectCallNotes, string> {
  const parsed = parseShape(text);
  if (Result.isFailure(parsed)) return parsed;
  const notes = parsed.success;
  const groups = Map.groupBy(itemsOf(notes), (item) => item.board);
  for (const [board, items] of groups) {
    const share = parseCallNotes(
      JSON.stringify(
        shareNotes(
          notes,
          notes.callId,
          items.map((item) => item.ref),
        ),
      ),
    );
    if (Result.isFailure(share)) {
      return Result.fail(`${share.failure} (for ${board ?? "no board"})`);
    }
  }
  return parsed;
}

export const refKey = (item: ItemRef) => `${item.list}:${item.index}`;

/**
 * The first route: each listed board's items, in board order, and the items that name no board or
 * one that is not listed. A board with no items gets no share.
 */
export function planShares(notes: ProjectCallNotes, boards: ReadonlyArray<string>) {
  const items = itemsOf(notes);
  return {
    shares: boards.flatMap((board) => {
      const mine = items.filter((item) => item.board === board).map((item) => item.ref);
      return mine.length === 0 ? [] : [{ board, items: mine }];
    }),
    unrouted: items
      .filter((item) => item.board === null || !boards.includes(item.board))
      .map((item) => item.ref),
  };
}

/** Each item's board now, from the newest share that holds it. An item with no entry has no board. */
export function itemBoards(shares: ReadonlyArray<Share>): ReadonlyMap<string, string> {
  return new Map(
    shares.flatMap((share) => share.items.map((item) => [refKey(item), share.board] as const)),
  );
}

/** Every item of the notes with its current board, or null. */
export const routedItems = (notes: ProjectCallNotes, shares: ReadonlyArray<Share>) => {
  const boards = itemBoards(shares);
  return itemsOf(notes).map(({ ref }) => ({ ref, board: boards.get(refKey(ref)) ?? null }));
};

/** Relative to the project. */
export const projectTranscriptPath = (callId: string) =>
  `${BOARDS_DIR}/${PROJECT_DIR}/${transcriptPath(callId)}`;
/** Relative to the project. Only the `call-router` agent writes it. */
export const projectNotesPath = (callId: string) =>
  `${BOARDS_DIR}/${PROJECT_DIR}/${callNotesPath(callId)}`;

/** How the app's message to the host orchestrator starts, which the brief names. */
const CALL_ROUTING_MESSAGE = "Call routing:";

/** Only ids, the user's title, absolute paths and board folders and names. No transcript or notes text. */
export const callRoutingMessage = (input: {
  readonly callId: string;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly boards: ReadonlyArray<{ readonly folder: string; readonly name: string }>;
  /** Set when the board moved a bad `notes.json` aside before this ask. */
  readonly retry?: { readonly at: string; readonly movedTo: string } | undefined;
}) =>
  [
    `${CALL_ROUTING_MESSAGE} call \`${input.callId}\`, ${input.title}.`,
    ...(input.retry === undefined
      ? []
      : [
          `Retry at ${input.retry.at}: the last \`notes.json\` broke its shape, so the board moved it to \`${input.workspaceRoot}/${input.retry.movedTo}\`. Start one \`call-router\` agent now.`,
        ]),
    `Transcript: \`${input.workspaceRoot}/${projectTranscriptPath(input.callId)}\``,
    `Notes: \`${input.workspaceRoot}/${projectNotesPath(input.callId)}\``,
    "Boards:",
    ...input.boards.map(
      (board) =>
        `- \`${board.folder}\` (${board.name}): \`${input.workspaceRoot}/${BOARDS_DIR}/${board.folder}/tickets.json\``,
    ),
  ].join("\n");

/** Where Send to… can put an item: any other board for new work, and for a ticket note only another board whose tickets hold its key. */
export function sendTargets(
  notes: ProjectCallNotes,
  item: ItemRef,
  boards: ReadonlyArray<{ readonly folder: string; readonly keys: ReadonlySet<string> }>,
  current: string | null,
): ReadonlyArray<string> {
  const ticket = item.list === "ticketNotes" ? notes.ticketNotes[item.index]?.ticket : undefined;
  return boards
    .filter((board) => board.folder !== current && (ticket === undefined || board.keys.has(ticket)))
    .map((board) => board.folder);
}
