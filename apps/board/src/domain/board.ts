import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

import { MAX_BUILDER_CAP, MAX_CLOUD_BUILDER_CAP, MIN_BUILDER_CAP } from "./builderCap";
import { SUPERVISOR_RULES_PATH } from "./supervisorAssets";
import { TicketSkill } from "./ticketSkill";

export const BOARDS_DIR = ".agentboard";
export const BOARD_FILE = "board.json";

/** Orchestrators run at most this many local builders until a board says otherwise. */
export const DEFAULT_BUILDER_CAP = 2;
export const DEFAULT_CLOUD_BUILDER_CAP = 5;
/** The private repo every board's cloud runs exchange briefs and results through (operator, 2026-12-10). */
export const LAB_REPO = "13kparkin/agent-lab";

export const Text = Schema.String.check(Schema.isNonEmpty());

/** Antigravity remote project identifier; rejects leading `-`, `..`, and control characters. */
export const AntigravityProject = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,119}$/),
  Schema.makeFilter((text) => !text.includes(".."), { message: "must not contain '..'" }),
);
export type AntigravityProject = typeof AntigravityProject.Type;

const decodeAntigravityProject = Schema.decodeUnknownResult(AntigravityProject);

export function normalizeAntigravityProject(
  raw: string | null,
): Result.Result<string | null, string> {
  const trimmed = raw === null ? null : raw.trim() || null;
  if (trimmed !== null && Result.isFailure(decodeAntigravityProject(trimmed))) {
    return Result.fail(
      "Invalid project name. Use letters, digits, spaces, '.', '_', '/', or '-', with no leading '-' or '..'.",
    );
  }
  return Result.succeed(trimmed);
}

const Doc = Schema.Struct({ name: Text, sentAt: Text });
export type Doc = typeof Doc.Type;

export const RoleOverride = Schema.Struct({
  /** The provider instance the user picked, never a `board-` copy. Missing: the board's own instance. */
  instanceId: Schema.optionalKey(Text),
  model: Text,
  /** Missing means the model's own default. */
  effort: Schema.optionalKey(Text),
});
export type RoleOverride = typeof RoleOverride.Type;

const FreeAgent = Schema.Struct({ threadId: Text, x: Schema.Finite, y: Schema.Finite });
export type FreeAgent = typeof FreeAgent.Type;

export const CallApp = Schema.Literals(["zoom", "teams", "chrome", "edge"]);
export type CallApp = typeof CallApp.Type;

export const Instant = Text.check(
  Schema.makeFilter((text) => !Number.isNaN(Date.parse(text)), {
    message: "must be a date and time",
  }),
);

/** A board folder name under `.agentboard`. */
export const Folder = Schema.String.check(Schema.isPattern(/^[a-z0-9-]+$/));

/** A move to another board that has not finished. Both boards' copies of the call carry the same value. */
const CallMove = Schema.Struct({ id: Text, from: Folder, to: Folder });
export type CallMove = typeof CallMove.Type;

/** Every call id is checked against this before the main process builds a path from it. */
export const CallId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9-]{1,64}$/));

/** The renderer's request to rename a call's artifacts folder, which main checks before any of it reaches a shell. */
export const MoveFilesInput = Schema.Struct({
  /** The project's absolute root in the engine's Linux. */
  root: Schema.String.check(Schema.isPattern(/^\/[^\n\t"]*$/)),
  from: Folder,
  to: Folder,
  callId: CallId,
  moveId: CallId,
  /** The source `board.json`'s id, so a root this shell can't see refuses instead of moving nothing. */
  fromBoardId: Schema.String.check(Schema.isPattern(/^[^\n\t"]+$/)),
});
export type MoveFilesInput = typeof MoveFilesInput.Type;

/** `refused` means the main process changed nothing. */
export type MoveAnswer = "moved" | `refused ${string}`;

export const CallEvent = Schema.Struct({
  id: Text,
  title: Text.check(Schema.isMaxLength(80)),
  /** ISO 8601 with an offset. */
  start: Instant,
  app: CallApp,
  /** When a take of the call first started on any PC, so a PC that holds no takes keeps the call while a take can exist. */
  recordedAt: Schema.optionalKey(Instant),
  move: Schema.optionalKey(CallMove),
});
export type CallEvent = typeof CallEvent.Type;

export const CardState = Schema.Literals(["todo", "done", "archived"]);
export type CardState = typeof CardState.Type;

export const Board = Schema.Struct({
  id: Text,
  slug: Text,
  name: Text,
  projectId: Text,
  /** Null until the board's orchestrator starts. */
  orchestratorThreadId: Schema.NullOr(Text),
  createdAt: Text,
  archived: Schema.Boolean,
  /** The local builder cap. Not renamed, so an older app still reads the board. */
  builderCap: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(MIN_BUILDER_CAP),
    Schema.isLessThanOrEqualTo(MAX_BUILDER_CAP),
  ),
  /** Cloud-capable roles run as cloud runs. Missing: off. Only the app writes this. */
  preferCloud: Schema.optionalKey(Schema.Boolean),
  /** Multi-step tickets run under one local supervisor. Missing: off. Only the app writes this. */
  supervisors: Schema.optionalKey(Schema.Boolean),
  /** Optional Antigravity remote project override. Missing: defaults to `<owner>/<repo>`. Only the app writes this. */
  antigravityProject: Schema.optionalKey(AntigravityProject),
  /** Missing: `DEFAULT_CLOUD_BUILDER_CAP`. Only the app writes this. */
  cloudBuilderCap: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_CLOUD_BUILDER_CAP),
    ),
  ),
  /** The name of the board's review template. No value means the system template. */
  reviewTemplate: Schema.optionalKey(Text),
  /** The ticket skill from Settings, which the app copies here for the orchestrator. No value means `create-ticket`. Only the app writes this. */
  ticketSkill: Schema.optionalKey(TicketSkill),
  /** Docs from before `docs.json`. The card shows them until the orchestrator copies them there once, and the schema keeps them so an app write cannot drop them first. */
  docs: Schema.optionalKey(Schema.Array(Doc)),
  /** Nothing reads it; the schema keeps it so an app write cannot drop it. */
  hiddenAdditions: Schema.optionalKey(Schema.Array(Text)),
  /** The model and effort the user set for a role, by role name. Each overrides the registry's default. Only the app writes this. */
  roleTargets: Schema.optionalKey(Schema.Record(Text, RoleOverride)),
  /** The all-boards picks as last saved from any client, so every client resolves the same registry. Only the app writes this. */
  roleDefaults: Schema.optionalKey(Schema.Record(Text, RoleOverride)),
  /** Each resolved `role_target` item's result, `Applied: ...` or `Rejected: ...`, by item id. Only the app writes this. */
  roleRequests: Schema.optionalKey(Schema.Record(Text, Text)),
  /** Per-board automatic model routing switch. Missing inherits `autoRoutingDefault`, else false. Only the app writes this. */
  autoRouting: Schema.optionalKey(Schema.Boolean),
  /** Snapshot of the desktop all-boards automatic routing default. Missing: false. Only the app writes this. */
  autoRoutingDefault: Schema.optionalKey(Schema.Boolean),
  /** Each resolved `setting_change` item's result, `Applied: ...` or `Rejected: ...`, by item id. Only the app writes this. */
  settingRequests: Schema.optionalKey(Schema.Record(Text, Text)),
  /** Agents the user started from the canvas, outside the orchestrator, at their place on it. Only the app writes this. */
  freeAgents: Schema.optionalKey(Schema.Array(FreeAgent)),
  /** Cards the user moved to To do or Done, or archived, by ticket key, thread id, or call id. Only the app writes this. */
  cardStates: Schema.optionalKey(Schema.Record(Text, CardState)),
  /** User-stopped supervisor threads (`threadId -> runId`, `"*"` while stopping), shared across desktop and phone. Only the app writes this. */
  stoppedSupervisors: Schema.optionalKey(Schema.Record(Text, Schema.String)),
  /** Call events the user entered by hand. Their Done and Archive states live in `cardStates` by call id. Only the app writes this. */
  calls: Schema.optionalKey(Schema.Array(CallEvent)),
});
export type Board = typeof Board.Type;

export interface BoardIssue {
  /** The `board.json` fields the decoder rejected, in file order. */
  readonly fields: ReadonlyArray<string>;
  readonly message: string;
}

/** A `board.json` field that was replaced or dropped on load. */
export interface BoardWarning {
  readonly field: string;
  readonly message: string;
}

export type LoadedBoard =
  | {
      readonly ok: true;
      readonly board: Board;
      readonly warnings?: ReadonlyArray<BoardWarning>;
    }
  | { readonly ok: false; readonly issue: BoardIssue };

/** A folder under `.agentboard` with its loaded `board.json`, or why it did not load. */
export type ListedBoard = LoadedBoard & { readonly folder: string };

/** The desktop hides a board that is archived, or whose project is. A board that did not parse still shows. */
export const isArchivedBoard = (
  project: { readonly archivedAt?: string | null | undefined },
  listed: ListedBoard,
): boolean => project.archivedAt != null || (listed.ok && listed.board.archived);

const decodeBoardJson = Schema.decodeUnknownResult(Schema.fromJsonString(Board));
const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1();

/** Decodes the text of a `board.json`, naming the fields that are missing or wrong. */
export function parseBoard(text: string): Result.Result<Board, BoardIssue> {
  return Result.mapError(decodeBoardJson(text, { errors: "all" }), (error): BoardIssue => {
    const issues = formatIssues(error.issue).issues;
    const fields = [
      ...new Set(issues.flatMap((issue) => (issue.path?.length ? [String(issue.path[0])] : []))),
    ];
    return {
      fields,
      message:
        fields.length > 0
          ? `board.json is invalid: ${issues.map((issue) => `${issue.path?.join(".") || "(file)"} ${issue.message}`).join("; ")}`
          : `board.json is not valid JSON or not a board: ${issues.map((issue) => issue.message).join("; ")}`,
    };
  });
}

const UNREPAIRABLE_FIELDS: ReadonlySet<string> = new Set([
  "id",
  "slug",
  "name",
  "projectId",
  "orchestratorThreadId",
  "createdAt",
  "archived",
]);

const LEDGERS = ["roleRequests", "settingRequests"] as const;
const LOST_LEDGER = "*";
const UNREADABLE_RESULT = "Unreadable result";

const lostLedgerMessage = (field: (typeof LEDGERS)[number]) =>
  `${field} could not be read, so these changes are off for this board. Remove old ${field === "roleRequests" ? "role_target" : "setting_change"} lines from foryou.jsonl, then delete the "${LOST_LEDGER}" entry in board.json`;

export const ledgerLost = (ledger: Readonly<Record<string, string>> | undefined): boolean =>
  ledger !== undefined && Object.hasOwn(ledger, LOST_LEDGER);

export function assertLedgerReadable(board: Board, field: (typeof LEDGERS)[number]) {
  if (ledgerLost(board[field])) throw new Error(lostLedgerMessage(field));
}

const ARRAY_ENTRIES = new Map<string, (entry: unknown) => boolean>([
  ["calls", Schema.is(CallEvent)],
  ["freeAgents", Schema.is(FreeAgent)],
  ["docs", Schema.is(Doc)],
  ["hiddenAdditions", Schema.is(Text)],
]);
const RECORD_ENTRIES = new Map<string, (entry: unknown) => boolean>([
  ["roleTargets", Schema.is(RoleOverride)],
  ["roleDefaults", Schema.is(RoleOverride)],
  ["cardStates", Schema.is(CardState)],
  ["stoppedSupervisors", Schema.is(Schema.String)],
  ["roleRequests", Schema.is(Text)],
  ["settingRequests", Schema.is(Text)],
]);

const decodeBoard = Schema.decodeUnknownSync(Board);
// Unknown, not Json: `1e999` parses to Infinity, which Json rejects by throwing.
const JsonObject = Schema.Record(Schema.String, Schema.Unknown);
const isObject = Schema.is(JsonObject);
const decodeObject = Schema.decodeUnknownSync(Schema.fromJsonString(JsonObject));
type RawBoard = {
  -readonly [K in keyof typeof JsonObject.Type]: (typeof JsonObject.Type)[K];
};

const clip = (text: string) => (text.length > 40 ? `${text.slice(0, 39)}…` : text);
const named = (names: ReadonlyArray<string>) =>
  clip(names.slice(0, 5).join(", ")) + (names.length > 5 ? ", …" : "");
const entries = (count: number) => `${count} invalid ${count === 1 ? "entry" : "entries"}`;

function repairCap(raw: RawBoard, field: "builderCap" | "cloudBuilderCap") {
  const value = raw[field];
  const local = field === "builderCap";
  const max = local ? MAX_BUILDER_CAP : MAX_CLOUD_BUILDER_CAP;
  const fallback = local ? DEFAULT_BUILDER_CAP : undefined;
  const saved = Number.isInteger(value) && Number(value) > max ? max : fallback;
  if (saved === undefined) delete raw[field];
  else raw[field] = saved;
  // JSON.stringify turns Infinity into "null".
  const was =
    value === undefined
      ? "missing"
      : clip(value === Infinity || value === -Infinity ? String(value) : JSON.stringify(value));
  return {
    field,
    message: `${field} was ${was} (allowed ${MIN_BUILDER_CAP} to ${max}); the app shows ${saved ?? DEFAULT_CLOUD_BUILDER_CAP}; save to apply it`,
  };
}

function repairField(raw: RawBoard, field: string): ReadonlyArray<BoardWarning> {
  if (field === "builderCap" || field === "cloudBuilderCap") return [repairCap(raw, field)];
  const value = raw[field];
  const ignored = (what: string) => [
    { field, message: `${field}: ${what}; the next save removes it` },
  ];
  const isItem = ARRAY_ENTRIES.get(field);
  if (isItem !== undefined && Array.isArray(value)) {
    const bad = value.flatMap((entry, index) => (isItem(entry) ? [] : [`entry ${index + 1}`]));
    raw[field] = value.filter(isItem);
    return ignored(`${entries(bad.length)} ignored (${named(bad)})`);
  }
  const isValue = RECORD_ENTRIES.get(field);
  const ledger = LEDGERS.some((name) => name === field);
  if (isValue !== undefined && isObject(value)) {
    const all = Object.entries(value);
    const bad = all.filter(([key, entry]) => key === "" || !isValue(entry)).map(([key]) => key);
    raw[field] = Object.fromEntries(
      all.flatMap(([key, entry]) => {
        if (key === "") return [];
        if (isValue(entry)) return [[key, entry]];
        return ledger ? [[key, UNREADABLE_RESULT]] : [];
      }),
    );
    if (!ledger) return ignored(`${entries(bad.length)} ignored (${named(bad)})`);
    return [
      {
        field,
        message: `${field}: ${entries(bad.length)} kept as already answered (${named(bad)})`,
      },
    ];
  }
  if (ledger) {
    raw[field] = { [LOST_LEDGER]: UNREADABLE_RESULT };
    return [];
  }
  delete raw[field];
  return [{ field, message: `${field} is invalid and ignored; the next save removes it` }];
}

function loaded(board: Board, repairs: ReadonlyArray<BoardWarning>): LoadedBoard {
  const lost = LEDGERS.filter((field) => ledgerLost(board[field])).map((field) => ({
    field,
    message: lostLedgerMessage(field),
  }));
  return { ok: true, board, warnings: [...repairs, ...lost] };
}

/**
 * `parseBoard`, except that a bad field other than the board's identity is repaired with a warning, so
 * the board still opens. A list or map loses only its bad
 * entries; a request ledger keeps a bad entry as answered. The next save keeps the repairs.
 */
export function parseBoardForLoad(text: string): LoadedBoard {
  const strict = parseBoard(text);
  if (Result.isSuccess(strict)) return loaded(strict.success, []);
  const { fields } = strict.failure;
  if (fields.length === 0 || fields.some((field) => UNREPAIRABLE_FIELDS.has(field))) {
    return { ok: false, issue: strict.failure };
  }
  const raw: RawBoard = { ...decodeObject(text) };
  const warnings = fields.flatMap((field) => repairField(raw, field));
  return loaded(decodeBoard(raw), warnings);
}

const decodeDocsJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Array(Doc)));

/** Decodes the orchestrator's `docs.json`, the files the user sent it as the board's docs. */
export function parseDocs(
  text: string,
): Result.Result<ReadonlyArray<Doc>, { readonly message: string }> {
  return Result.mapError(decodeDocsJson(text, { errors: "all" }), (error) => ({
    message: `docs.json is invalid: ${formatIssues(error.issue)
      .issues.map((issue) => `${issue.path?.join(".") || "(file)"} ${issue.message}`)
      .join("; ")}`,
  }));
}

/** The store with one card's state set; null puts the card back on the canvas. */
export function withCardState<
  S extends { readonly cardStates?: Readonly<Record<string, CardState>> },
>(store: S, key: string, state: CardState | null): S {
  const { [key]: _replaced, ...others } = store.cardStates ?? {};
  return { ...store, cardStates: state === null ? others : { ...others, [key]: state } };
}

export const MAX_STOPPED_SUPERVISORS = 100;

/** The board with one user-stopped supervisor thread recorded (`threadId -> runId`, null removes it), capped at 100 newest entries. */
export function withStoppedSupervisor(board: Board, threadId: string, runId: string | null): Board {
  const current = board.stoppedSupervisors;
  if (runId === null) {
    if (current === undefined || !(threadId in current)) return board;
    const { [threadId]: _removed, ...rest } = current;
    if (Object.keys(rest).length === 0) {
      const { stoppedSupervisors: _empty, ...without } = board;
      return without;
    }
    return { ...board, stoppedSupervisors: rest };
  }
  if (current?.[threadId] === runId) return board;
  const rest = Object.entries(current ?? {}).filter(([key]) => key !== threadId);
  const entries = [...rest, [threadId, runId] as const].slice(-MAX_STOPPED_SUPERVISORS);
  return { ...board, stoppedSupervisors: Object.fromEntries(entries) };
}

export const stoppedSupervisorsMap = (
  board: Pick<Board, "stoppedSupervisors"> | null | undefined,
): ReadonlyMap<string, string> => new Map(Object.entries(board?.stoppedSupervisors ?? {}));

/** A role-pick map with one role set; null removes it. */
export function withPick(
  picks: Readonly<Record<string, RoleOverride>> | undefined,
  role: string,
  target: RoleOverride | null,
) {
  const { [role]: _replaced, ...others } = picks ?? {};
  return target === null ? others : { ...others, [role]: target };
}

/** The board with one role's own target set; null removes it. */
export const withRoleTarget = (board: Board, role: string, target: RoleOverride | null): Board => ({
  ...board,
  roleTargets: withPick(board.roleTargets, role, target),
});

/** The board with its Antigravity remote project set; null removes the key. */
export function withAntigravityProject(board: Board, project: string | null): Board {
  if (project === null) {
    const { antigravityProject: _cleared, ...rest } = board;
    return rest;
  }
  return { ...board, antigravityProject: project };
}

export const cloudSettings = (board: Board) => ({
  preferCloud: board.preferCloud ?? false,
  cloudBuilderCap: board.cloudBuilderCap ?? DEFAULT_CLOUD_BUILDER_CAP,
  antigravityProject: board.antigravityProject ?? null,
});

export const effectiveAutoRouting = (
  board: Pick<Board, "autoRouting" | "autoRoutingDefault">,
  localDefault = false,
): boolean => board.autoRouting ?? board.autoRoutingDefault ?? localDefault;

/** What the app tells the orchestrator after the user changes where agents run or a cap. */
export const BUILDERS_MESSAGE = "Builders:";

export function buildersMessage(board: Board, boardDir?: string): string {
  const cloud = cloudSettings(board);
  const project =
    cloud.antigravityProject === null ? "" : `, agy project ${cloud.antigravityProject}`;
  const supervisors =
    board.supervisors === undefined ? "" : `, supervisors ${board.supervisors ? "on" : "off"}`;
  const readRules =
    board.supervisors === true && boardDir !== undefined
      ? ` Read ${boardDir}/${SUPERVISOR_RULES_PATH} before you start work.`
      : "";
  return `${BUILDERS_MESSAGE} prefer cloud ${cloud.preferCloud ? "on" : "off"}, cloud ${cloud.cloudBuilderCap}, local ${board.builderCap}${project}${supervisors}.${readRules}`;
}

export function serializeBoard(board: Board): string {
  return `${JSON.stringify(board, null, 2)}\n`;
}

/** `Claude connector` becomes `claude-connector`; a name with no letters or digits becomes `board`. */
export function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "board" : slug;
}

/** The slug for a new board's folder: `claude-connector`, then `claude-connector-2` once it is taken. */
export function uniqueSlug(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = slugify(name);
  if (!used.has(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
}
