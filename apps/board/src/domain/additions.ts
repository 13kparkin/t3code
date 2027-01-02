import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

import { GLANCE_LINES } from "./glance";
import { STAGE_LABEL, TICKET_STAGES, type Ticket, type TicketStage } from "./ticket";

const Str = (max: number) => Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(max));
const Stage = Schema.Literals(TICKET_STAGES);
const Stages = Schema.Array(Stage).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(TICKET_STAGES.length),
);
const LIST_ROWS = 20;

const TextBlock = Schema.Struct({ type: Schema.Literal("text"), text: Str(500) });

const StatBlock = Schema.Struct({
  type: Schema.Literal("stat"),
  label: Str(40),
  value: Schema.optionalKey(Str(40)),
  stages: Schema.optionalKey(Stages),
}).check(
  Schema.makeFilter((block) => (block.value === undefined) !== (block.stages === undefined), {
    message: "needs exactly one of value or stages",
  }),
);

const ListRow = Schema.Struct({
  text: Schema.optionalKey(Str(160)),
  ticket: Schema.optionalKey(Str(40)),
  done: Schema.optionalKey(Schema.Boolean),
}).check(
  Schema.makeFilter((row) => row.text !== undefined || row.ticket !== undefined, {
    message: "needs text or ticket",
  }),
);

const ListBlock = Schema.Struct({
  type: Schema.Literal("list"),
  items: Schema.optionalKey(Schema.Array(ListRow).check(Schema.isMaxLength(LIST_ROWS))),
  stages: Schema.optionalKey(Stages),
}).check(
  Schema.makeFilter((block) => (block.items === undefined) !== (block.stages === undefined), {
    message: "needs exactly one of items or stages",
  }),
);

const Cell = Schema.String.check(Schema.isMaxLength(120));
const TableBlock = Schema.Struct({
  type: Schema.Literal("table"),
  columns: Schema.Array(Cell).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
  rows: Schema.Array(Schema.Array(Cell).check(Schema.isMaxLength(6))).check(Schema.isMaxLength(12)),
});

const LinkBlock = Schema.Struct({
  type: Schema.Literal("link"),
  label: Str(40),
  href: Str(500).check(
    Schema.makeFilter((href) => /^https?:\/\//i.test(href) && URL.canParse(href), {
      message: "must be an http or https link",
    }),
  ),
});

/** A `.md` path under the board folder. The engine reads `/…` and `~/…` anywhere on the host, so both are refused. */
export const isNotePath = (path: string) =>
  path.length <= 300 &&
  !path.startsWith("~") &&
  !/[\\:\0]/.test(path) &&
  path.split("/").every((part) => part !== "" && part !== "." && part !== "..") &&
  /\.md$/i.test(path);

const FileBlock = Schema.Struct({
  type: Schema.Literal("file"),
  path: Str(300).check(
    Schema.makeFilter(isNotePath, { message: "must be a .md path inside the board folder" }),
  ),
});

const LineBlock = Schema.Union([TextBlock, StatBlock]);
const Block = Schema.Union([TextBlock, StatBlock, ListBlock, TableBlock, LinkBlock, FileBlock]);
export type Block = typeof Block.Type;

const Base = {
  id: Schema.String.check(Schema.isPattern(/^[a-z0-9-]{1,40}$/)),
  title: Str(60),
  asOf: Str(40).check(
    Schema.makeFilter((text) => !Number.isNaN(Date.parse(text)), {
      message: "must be an ISO time",
    }),
  ),
  recipe: Schema.optionalKey(Str(300)),
};
const hasFile = (blocks: ReadonlyArray<Block>) => blocks.some((block) => block.type === "file");
const Blocks = Schema.Array(Block).check(Schema.isMinLength(1), Schema.isMaxLength(8));
const PlainBlocks = Blocks.check(
  Schema.makeFilter((blocks) => !hasFile(blocks), {
    message: "a file block goes only in a canvas item",
  }),
);
const CanvasBlocks = Blocks.check(
  Schema.makeFilter((blocks) => blocks.length === 1 || !hasFile(blocks), {
    message: "a file block must be the note's only block",
  }),
);
/** A canvas note's size bounds in canvas px. The board's resize keeps to them too. */
export const NOTE_SIZE = { min: { width: 160, height: 60 }, max: { width: 1200, height: 2000 } };
const Px = (minimum: number, maximum: number) =>
  Schema.Finite.check(Schema.isBetween({ minimum, maximum }));
/** A canvas note's place and size in canvas px, each optional. Past its height or max height its blocks scroll. */
const Frame = Schema.Struct({
  x: Schema.optionalKey(Px(0, 10000)),
  y: Schema.optionalKey(Px(0, 10000)),
  width: Schema.optionalKey(Px(NOTE_SIZE.min.width, NOTE_SIZE.max.width)),
  height: Schema.optionalKey(Px(NOTE_SIZE.min.height, NOTE_SIZE.max.height)),
  maxHeight: Schema.optionalKey(Px(NOTE_SIZE.min.height, NOTE_SIZE.max.height)),
}).check(
  Schema.makeFilter((frame) => (frame.x === undefined) === (frame.y === undefined), {
    message: "needs both x and y, or neither",
  }),
);
const OneLine = Schema.Array(LineBlock).check(Schema.isMinLength(1), Schema.isMaxLength(1));

/** `canvas` is a note of its own, after the stage lanes unless its `frame` places it. `new_lane` adds a lane to the canvas. */
const Addition = Schema.Union([
  Schema.Struct({
    ...Base,
    place: Schema.Literal("canvas"),
    frame: Schema.optionalKey(Frame),
    blocks: CanvasBlocks,
  }),
  Schema.Struct({
    ...Base,
    place: Schema.Literal("lane"),
    lane: Schema.Literals(TICKET_STAGES.filter((stage) => stage !== "off_path")),
    blocks: PlainBlocks,
  }),
  Schema.Struct({
    ...Base,
    place: Schema.Literal("new_lane"),
    stages: Schema.optionalKey(Stages),
    tickets: Schema.optionalKey(
      Schema.Array(Str(40)).check(Schema.isMinLength(1), Schema.isMaxLength(40)),
    ),
  }).check(
    Schema.makeFilter((item) => item.stages !== undefined || item.tickets !== undefined, {
      message: "needs stages or tickets",
    }),
  ),
  Schema.Struct({ ...Base, place: Schema.Literal("ticket"), ticket: Str(40), blocks: PlainBlocks }),
  Schema.Struct({ ...Base, place: Schema.Literal("glance"), ticket: Str(40), blocks: OneLine }),
  Schema.Struct({ ...Base, place: Schema.Literal("orchestrator"), blocks: OneLine }),
]);
export type Addition = typeof Addition.Type;
export type CanvasAddition = Extract<Addition, { place: "canvas" }>;
export type NewLaneAddition = Extract<Addition, { place: "new_lane" }>;
export type BlockAddition = Exclude<Addition, NewLaneAddition>;

const MAX_ITEMS = 12;
const MAX_PROBLEMS = 5;
const PLACE_CAP = {
  canvas: 4,
  lane: MAX_ITEMS,
  new_lane: 4,
  ticket: MAX_ITEMS,
  glance: MAX_ITEMS,
  orchestrator: 3,
} as const satisfies Record<Addition["place"], number>;
const GLANCE_LABELS = new Set(GLANCE_LINES.map((line) => line.label));

const decodeFile = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Array(Schema.Unknown)));
const decodeId = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }));
const decodeItem = Schema.decodeUnknownResult(Addition);
const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1();

export interface ParsedAdditions {
  /** Null when the file is not a JSON array, so the board keeps the last items it could read. */
  readonly items: ReadonlyArray<Addition> | null;
  readonly problems: ReadonlyArray<string>;
}

/** Decodes `additions.json` one item at a time. A bad or over-cap item is skipped and named in a problem, and its siblings still draw. */
export function parseAdditions(text: string): ParsedAdditions {
  const file = decodeFile(text);
  if (Result.isFailure(file)) {
    const reason = formatIssues(file.failure.issue).issues[0]?.message;
    return { items: null, problems: [`additions.json is not a JSON array: ${reason}`] };
  }
  const items: Addition[] = [];
  const problems: string[] = [];
  let skipped = 0;
  file.success.forEach((entry, index) => {
    const id = Option.match(decodeId(entry), {
      onNone: () => `#${index}`,
      onSome: (named) => (named.id.length > 40 ? `${named.id.slice(0, 40)}…` : named.id),
    });
    const skip = (why: string) => {
      skipped += 1;
      if (problems.length < MAX_PROBLEMS) problems.push(`additions.json "${id}" ${why}`);
    };
    const decoded = decodeItem(entry, { errors: "all" });
    if (Result.isFailure(decoded)) {
      skip(
        formatIssues(decoded.failure.issue)
          .issues.map((issue) => `${issue.path?.join(".") || "(item)"} ${issue.message}`)
          .join("; "),
      );
      return;
    }
    const item = decoded.success;
    if (items.length >= MAX_ITEMS) skip(`(item) is past the ${MAX_ITEMS}-item cap`);
    else if (items.some((other) => other.id === item.id)) skip("id is used by an earlier item");
    else if (items.filter((other) => other.place === item.place).length >= PLACE_CAP[item.place]) {
      skip(`place is past the cap of ${PLACE_CAP[item.place]} ${item.place} items`);
    } else if (
      item.place === "lane" &&
      items.some((other) => other.place === "lane" && other.lane === item.lane)
    ) {
      skip(`lane already has an item: ${item.lane}`);
    } else if (item.place === "glance" && GLANCE_LABELS.has(item.title)) {
      skip(`title is a built-in At a glance line: ${item.title}`);
    } else items.push(item);
  });
  if (skipped > MAX_PROBLEMS) problems.push(`additions.json: …and ${skipped - MAX_PROBLEMS} more`);
  return { items, problems };
}

const isLive = (block: Block) =>
  block.type === "file" ||
  ((block.type === "stat" || block.type === "list") && block.stages !== undefined);

/** An item whose blocks are all live has no snapshot to date. */
export const hasSnapshot = (item: BlockAddition) => !item.blocks.every(isLive);

export interface DrawnRow {
  readonly text: string;
  /** The key of a ticket on the board, which the row opens. */
  readonly ticket?: string;
  readonly done?: boolean;
}

export type DrawnBlock =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "stat"; readonly label: string; readonly value: string }
  | { readonly type: "list"; readonly rows: ReadonlyArray<DrawnRow> }
  | {
      readonly type: "table";
      readonly columns: ReadonlyArray<string>;
      readonly rows: ReadonlyArray<ReadonlyArray<string>>;
    }
  | { readonly type: "link"; readonly label: string; readonly href: string; readonly host: string }
  | { readonly type: "file"; readonly path: string };

const ticketLine = (ticket: Ticket) =>
  `${ticket.key} ${ticket.title} (${STAGE_LABEL[ticket.stage]})`;

const inStages = (tickets: ReadonlyArray<Ticket>, stages: ReadonlyArray<TicketStage>) =>
  tickets.filter((ticket) => stages.includes(ticket.stage));

/** A block as the board draws it, with `ticket` rows and `stages` read from the current tickets. */
export function resolveBlock(block: Block, tickets: ReadonlyArray<Ticket>): DrawnBlock {
  switch (block.type) {
    case "stat":
      return {
        type: "stat",
        label: block.label,
        value:
          block.stages === undefined
            ? (block.value ?? "")
            : String(inStages(tickets, block.stages).length),
      };
    case "list":
      return {
        type: "list",
        rows:
          block.stages === undefined
            ? (block.items ?? []).map((row): DrawnRow => {
                const ticket = tickets.find((entry) => entry.key === row.ticket);
                const text = [ticket === undefined ? row.ticket : ticketLine(ticket), row.text]
                  .filter((part) => part !== undefined)
                  .join(" · ");
                return {
                  text,
                  ...(ticket === undefined ? {} : { ticket: ticket.key }),
                  ...(row.done === undefined ? {} : { done: row.done }),
                };
              })
            : inStages(tickets, block.stages)
                .slice(0, LIST_ROWS)
                .map((ticket) => ({ text: ticketLine(ticket), ticket: ticket.key })),
      };
    case "link":
      return { type: "link", label: block.label, href: block.href, host: new URL(block.href).host };
    default:
      return block;
  }
}

/** The one-line text of a glance or orchestrator item. */
export function lineText(item: BlockAddition, tickets: ReadonlyArray<Ticket>): string {
  const [block] = item.blocks;
  if (block === undefined) return "";
  const drawn = resolveBlock(block, tickets);
  return drawn.type === "text" ? drawn.text : drawn.type === "stat" ? drawn.value : "";
}
