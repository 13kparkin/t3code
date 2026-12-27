import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import {
  type Board,
  BOARD_FILE,
  BOARDS_DIR,
  type ListedBoard,
  type CallEvent,
  type CallMove,
  type CardState,
  type FreeAgent,
  DEFAULT_BUILDER_CAP,
  parseBoard,
  type RoleOverride,
  serializeBoard,
  uniqueSlug,
  withAntigravityProject,
  withCardState,
  withPick,
  withRoleTarget,
} from "../domain/board";
import {
  PROJECT_DIR,
  PROJECT_FILE,
  parseProjectStore,
  type ProjectStore,
  serializeProjectStore,
} from "../domain/projectCalls";
import { callNotesPath } from "../domain/callNotes";
import type { ReviewTemplate } from "../domain/reviewTemplate";
import type { TicketSkill } from "../domain/ticketSkill";
import { REGISTRY_FILE } from "../domain/roleRegistry";
import { REGISTRY_TEXT, ROLES, roleFiles } from "../orchestrator/roles";
import QUALITY_SCRIPT from "../../scripts/quality.mjs?raw";
import BLIND_SCRIPT from "../../scripts/quality-blind.mjs?raw";
import CLOUD_COPY_SCRIPT from "../../scripts/cloud-copy.mjs?raw";
import CLAUDE_CLOUD_SCRIPT from "../../scripts/claude-cloud.mjs?raw";
import AGY_CLOUD_SCRIPT from "../../scripts/agy-cloud.mjs?raw";
import STORE_COMPACT_SCRIPT from "../../scripts/store-compact.mjs?raw";

/**
 * The engine's project file calls. Every path is relative to the project, because
 * `projects.listEntries` rejects an absolute `directoryPath` and `projects.writeFile` only writes
 * inside the project.
 */
export interface ProjectFiles {
  /** Entries under a project-relative directory, or null when it does not exist. */
  readonly list: (
    cwd: string,
    directory: string,
  ) => Promise<ReadonlyArray<{ readonly path: string; readonly kind: string }> | null>;
  /** The file's text, or null when it does not exist. */
  readonly read: (cwd: string, path: string) => Promise<string | null>;
  readonly write: (cwd: string, path: string, contents: string) => Promise<void>;
}

export type ValidBoard = Extract<ListedBoard, { readonly ok: true }>;

/** A board that parsed and is not archived. */
export const isLiveBoard = (listed: ListedBoard): listed is ValidBoard =>
  listed.ok && !listed.board.archived;

const IGNORE_FILE = `${BOARDS_DIR}/.gitignore`;
const boardPath = (folder: string) => `${BOARDS_DIR}/${folder}/${BOARD_FILE}`;
const STORE_FILES = {
  "tickets.json": "[]",
  "foryou.jsonl": "",
  "decisions.tsv": "",
  "additions.json": "[]",
  "cloud-runs.json": "[]",
  "ticket-details.json": "{}",
  "preferences.md": "",
  "gates.md": "",
  "smoke.md": "",
  "quality.md": "",
};
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

async function listFolders(files: ProjectFiles, cwd: string) {
  const entries = (await files.list(cwd, BOARDS_DIR)) ?? [];
  return {
    folders: entries
      .filter((entry) => entry.kind === "directory")
      .map((entry) => baseName(entry.path)),
    hasIgnoreFile: entries.some((entry) => entry.path === IGNORE_FILE),
  };
}

// Claude's own naming rule, which also keeps a folder name from adding text to the board facts.
const SKILL_NAME = /^[\w-]{1,64}$/;

/** The skills in a project's `.claude/skills` and `.agents/skills`, each a folder that holds a `SKILL.md`. */
export async function projectSkillNames(files: ProjectFiles, cwd: string) {
  const names: string[] = [];
  for (const folder of [".claude/skills", ".agents/skills"]) {
    for (const { path, kind } of (await files.list(cwd, folder)) ?? []) {
      if (kind !== "directory" || !SKILL_NAME.test(baseName(path))) continue;
      const entries = (await files.list(cwd, path)) ?? [];
      if (entries.some((entry) => entry.path === `${path}/SKILL.md`)) names.push(baseName(path));
    }
  }
  return names;
}

async function seedStoreFiles(files: ProjectFiles, cwd: string, folder: string) {
  for (const [name, contents] of Object.entries(STORE_FILES)) {
    const path = `${BOARDS_DIR}/${folder}/${name}`;
    if ((await files.read(cwd, path)) === null) await files.write(cwd, path, contents);
  }
}

const ROLES_MANIFEST = "roles/.app-written.json";
const decodeManifest = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);

export const sha256 = async (text: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

const refreshing = new Map<string, Promise<void>>();

const APP_FILES = [
  ...ROLES.map((role) => ({
    key: role.file,
    path: `roles/${role.file}`,
    text: roleFiles.get(role.file),
  })),
  { key: "bin/quality.mjs", path: "bin/quality.mjs", text: QUALITY_SCRIPT },
  { key: "bin/quality-blind.mjs", path: "bin/quality-blind.mjs", text: BLIND_SCRIPT },
  { key: "bin/cloud-copy.mjs", path: "bin/cloud-copy.mjs", text: CLOUD_COPY_SCRIPT },
  { key: "bin/claude-cloud.mjs", path: "bin/claude-cloud.mjs", text: CLAUDE_CLOUD_SCRIPT },
  { key: "bin/agy-cloud.mjs", path: "bin/agy-cloud.mjs", text: AGY_CLOUD_SCRIPT },
  { key: "bin/store-compact.mjs", path: "bin/store-compact.mjs", text: STORE_COMPACT_SCRIPT },
];

/**
 * Writes the app's role files and the scripts in `bin/`, replacing a copy only when it matches the hash the app recorded or is
 * empty, so a user's edit is kept. It writes the registry only when that file is missing or empty.
 * A second call for the same board joins the running one, because the engine fails a read that races
 * a write creating the same file.
 */
export function refreshRoles(files: ProjectFiles, cwd: string, folder: string): Promise<void> {
  const key = `${cwd}/${BOARDS_DIR}/${folder}`;
  const running =
    refreshing.get(key) ?? writeRoles(files, cwd, folder).finally(() => refreshing.delete(key));
  refreshing.set(key, running);
  return running;
}

async function writeRoles(files: ProjectFiles, cwd: string, folder: string) {
  const dir = `${BOARDS_DIR}/${folder}`;
  const raw = await files.read(cwd, `${dir}/${ROLES_MANIFEST}`);
  const written = raw === null ? {} : Option.getOrElse(decodeManifest(raw), () => ({}));
  const next = { ...written };
  const registryPath = `${dir}/roles/${REGISTRY_FILE}`;
  if (!(await files.read(cwd, registryPath))) await files.write(cwd, registryPath, REGISTRY_TEXT);
  for (const { key, path: file, text } of APP_FILES) {
    if (text === undefined) throw new Error(`The board file ${file} is missing from the app.`);
    const path = `${dir}/${file}`;
    const current = await files.read(cwd, path);
    const appHash = await sha256(text);
    if (current !== text) {
      // An empty copy is a write the disk lost, not an edit, with or without a record of it.
      if (current && (await sha256(current)) !== written[key]) {
        continue;
      }
      await files.write(cwd, path, text);
    }
    next[key] = appHash;
  }
  if (JSON.stringify(next) !== JSON.stringify(written)) {
    await files.write(cwd, `${dir}/${ROLES_MANIFEST}`, JSON.stringify(next, null, 2));
  }
}

/** Writes the board's `roles/registry.md` when its text differs. It is generated routing, so an edit is replaced. */
export function writeRegistry(files: ProjectFiles, cwd: string, folder: string, text: string) {
  const key = `${cwd}/${BOARDS_DIR}/${folder}`;
  const path = `${BOARDS_DIR}/${folder}/roles/${REGISTRY_FILE}`;
  const running = (refreshing.get(key) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      if ((await files.read(cwd, path)) !== text) await files.write(cwd, path, text);
    })
    .finally(() => {
      if (refreshing.get(key) === running) refreshing.delete(key);
    });
  refreshing.set(key, running);
  return running;
}

/** Boards read at once, which keeps a project with many boards from flooding the socket. */
const READ_BATCH = 8;

/** Every `.agentboard/<slug>/board.json` in the project. A broken one is listed with its issue. */
export async function listBoards(
  files: ProjectFiles,
  cwd: string,
  refresh: boolean,
): Promise<ReadonlyArray<ListedBoard>> {
  const { folders } = await listFolders(files, cwd);
  const readOne = async (folder: string): Promise<ListedBoard | null> => {
    const text = await files.read(cwd, boardPath(folder));
    if (text === null) return null;
    const parsed = parseBoard(text);
    if (Result.isFailure(parsed)) return { ok: false, folder, issue: parsed.failure };
    if (refresh) {
      await seedStoreFiles(files, cwd, folder).catch(() => undefined);
      await refreshRoles(files, cwd, folder).catch(() => undefined);
    }
    return { ok: true, folder, board: parsed.success };
  };
  const listed: Array<ListedBoard | null> = [];
  for (let start = 0; start < folders.length; start += READ_BATCH) {
    listed.push(...(await Promise.all(folders.slice(start, start + READ_BATCH).map(readOne))));
  }
  return listed
    .filter((board) => board !== null)
    .toSorted((a, b) => a.folder.localeCompare(b.folder));
}

export interface NewBoard {
  readonly id: string;
  readonly projectId: string;
  readonly name: string;
  readonly createdAt: string;
}

/** Writes `.agentboard/<slug>/board.json` and the store files, and the `.gitignore` that keeps git out of the whole folder. */
export async function createBoard(
  files: ProjectFiles,
  cwd: string,
  input: NewBoard,
): Promise<ValidBoard> {
  const { folders, hasIgnoreFile } = await listFolders(files, cwd);
  const slug = uniqueSlug(input.name, folders);
  const board: Board = {
    ...input,
    slug,
    orchestratorThreadId: null,
    archived: false,
    builderCap: DEFAULT_BUILDER_CAP,
  };
  if (!hasIgnoreFile) await files.write(cwd, IGNORE_FILE, "*\n");
  await files.write(cwd, boardPath(slug), serializeBoard(board));
  await seedStoreFiles(files, cwd, slug);
  return { ok: true, folder: slug, board };
}

export function writeBoard(files: ProjectFiles, cwd: string, folder: string, board: Board) {
  return files.write(cwd, boardPath(folder), serializeBoard(board));
}

export async function readBoard(files: ProjectFiles, cwd: string, folder: string) {
  const text = await files.read(cwd, boardPath(folder));
  if (text === null) throw new Error(`${boardPath(folder)} is missing.`);
  const parsed = parseBoard(text);
  if (Result.isFailure(parsed)) throw new Error(parsed.failure.message);
  return parsed.success;
}

let changing: Promise<unknown> = Promise.resolve();

/** Applies `change` to the board read fresh from its own file and resolves to the saved board. Calls run one at a time, so two quick changes both count. */
function changeBoard(
  files: ProjectFiles,
  cwd: string,
  folder: string,
  change: (board: Board) => Board,
): Promise<Board> {
  const run = changing.then(async () => {
    const board = change(await readBoard(files, cwd, folder));
    await writeBoard(files, cwd, folder, board);
    return board;
  });
  changing = run.catch(() => undefined);
  return run;
}

/** Writes only the given fields (an undefined review template or ticket skill removes its key) into the board's own file. */
export const updateBoard = (
  files: ProjectFiles,
  cwd: string,
  folder: string,
  fields: Omit<Partial<Board>, "reviewTemplate" | "ticketSkill"> & {
    reviewTemplate?: string | undefined;
    ticketSkill?: TicketSkill | undefined;
  },
) =>
  changeBoard(files, cwd, folder, (current) => {
    const { reviewTemplate, ticketSkill, ...rest } = { ...current, ...fields };
    return {
      ...rest,
      ...(reviewTemplate === undefined ? {} : { reviewTemplate }),
      ...(ticketSkill === undefined ? {} : { ticketSkill }),
    };
  });

/** Moves every board in the project that picked template `from` to `to` (undefined resets to default), and resolves to those boards as saved. */
export async function retargetReviewTemplate(
  files: ProjectFiles,
  cwd: string,
  from: string,
  to: string | undefined,
): Promise<ReadonlyArray<ValidBoard>> {
  const picked = (await listBoards(files, cwd, false)).filter(
    (listed): listed is ValidBoard => listed.ok && listed.board.reviewTemplate === from,
  );
  if (from === to) return picked;
  const moved: ValidBoard[] = [];
  for (const listed of picked) {
    moved.push({
      ...listed,
      board: await updateBoard(files, cwd, listed.folder, { reviewTemplate: to }),
    });
  }
  return moved;
}

/** Sets one card's state; null puts it back on the canvas. */
export const changeCardState = (
  files: ProjectFiles,
  cwd: string,
  folder: string,
  key: string,
  state: CardState | null,
) => changeCallList(files, cwd, folder, (list) => withCardState(list, key, state));

/** Adds a free agent, or moves the one with the same thread. */
export const placeFreeAgent = (
  files: ProjectFiles,
  cwd: string,
  folder: string,
  agent: FreeAgent,
) =>
  changeBoard(files, cwd, folder, (board) => ({
    ...board,
    freeAgents: [
      ...(board.freeAgents ?? []).filter((entry) => entry.threadId !== agent.threadId),
      agent,
    ],
  }));

async function readProject(files: ProjectFiles, cwd: string) {
  const parsed = parseProjectStore(await files.read(cwd, PROJECT_FILE));
  if (Result.isFailure(parsed)) throw new Error(parsed.failure);
  return parsed.success;
}

/** Like `changeBoard`, for `project.json`. A file that does not parse is never written over. */
export function changeProject(
  files: ProjectFiles,
  cwd: string,
  change: (store: ProjectStore) => ProjectStore,
): Promise<ProjectStore> {
  const run = changing.then(async () => {
    const store = change(await readProject(files, cwd));
    await files.write(cwd, PROJECT_FILE, serializeProjectStore(store));
    return store;
  });
  changing = run.catch(() => undefined);
  return run;
}

/**
 * Mirrors desktop custom review templates read-only into `.agentboard/_project/project.json` so
 * mobile can pick them. Never creates `.agentboard/` in non-board projects, ensures `.gitignore`
 * exists before writing, and skips writing when the serialized list is unchanged.
 */
export async function syncProjectReviewTemplates(
  files: ProjectFiles,
  cwd: string,
  templates: ReadonlyArray<ReviewTemplate>,
): Promise<void> {
  const entries = await files.list(cwd, BOARDS_DIR);
  if (entries === null) return;
  const parsed = parseProjectStore(await files.read(cwd, PROJECT_FILE));
  if (Result.isFailure(parsed)) return;
  const current = parsed.success.reviewTemplates ?? [];
  if (JSON.stringify(current) === JSON.stringify(templates)) return;
  if (!entries.some((entry) => entry.path === IGNORE_FILE)) {
    await files.write(cwd, IGNORE_FILE, "*\n");
  }
  await changeProject(files, cwd, (store) => {
    const { reviewTemplates: _prev, ...rest } = store;
    return templates.length === 0 ? rest : { ...rest, reviewTemplates: [...templates] };
  });
}

type CallList = Pick<ProjectStore, "cardStates"> & { readonly calls?: ProjectStore["calls"] };

/** Applies `change` to the calls and card states of a board's `board.json`, or of `project.json` for folder `_project`. */
const changeCallList = (
  files: ProjectFiles,
  cwd: string,
  folder: string,
  change: (list: CallList) => CallList,
): Promise<Board | ProjectStore> =>
  folder === PROJECT_DIR
    ? changeProject(files, cwd, (store) => {
        const changed = change(store);
        return { ...store, ...changed, calls: changed.calls ?? store.calls };
      })
    : changeBoard(files, cwd, folder, (board) => ({ ...board, ...change(board) }));

/** Adds a call event, or updates the one with the same id in its place, keeping its `recordedAt` mark. */
export const putCall = (files: ProjectFiles, cwd: string, folder: string, call: CallEvent) =>
  changeCallList(files, cwd, folder, ({ calls = [] }) => ({
    calls: calls.some((entry) => entry.id === call.id)
      ? calls.map((entry) => (entry.id === call.id ? { ...entry, ...call } : entry))
      : [...calls, call],
  }));

/** Changes a call the editor opened, in its place. A call that left the board since is not added back. */
export const editCall = (files: ProjectFiles, cwd: string, folder: string, call: CallEvent) =>
  changeCallList(files, cwd, folder, ({ calls = [] }) => {
    if (!calls.some((entry) => entry.id === call.id)) {
      throw new Error("This call is no longer on this board.");
    }
    return { calls: calls.map((entry) => (entry.id === call.id ? { ...entry, ...call } : entry)) };
  });

/** The card-state keys that go with a call when it moves: its own, its takes', and its artifacts folder's. */
const isCallKey = (id: string, key: string) =>
  key === id ||
  key.startsWith(`take:${id}/`) ||
  key === `dir:artifacts/calls/${id}` ||
  key.startsWith(`dir:artifacts/calls/${id}/`) ||
  key.startsWith(`file:artifacts/calls/${id}/`);

/** Sets `move` on a call that has none, and resolves to the call as saved, or undefined when the board no longer holds it. */
export const markCallMove = async (files: ProjectFiles, cwd: string, move: CallMove, id: string) =>
  (
    await changeBoard(files, cwd, move.from, (board) => ({
      ...board,
      calls: (board.calls ?? []).map((call) =>
        call.id === id && call.move === undefined ? { ...call, move } : call,
      ),
    }))
  ).calls?.find((call) => call.id === id);

/** Puts the source's call and its card states on the target, while the source still holds it. The source's notes.json key stays behind, so the target's new notes show. */
export async function copyMovedCall(files: ProjectFiles, cwd: string, move: CallMove, id: string) {
  const source = await readBoard(files, cwd, move.from);
  const call = source.calls?.find((entry) => entry.id === id);
  if (call === undefined) return;
  const states = Object.entries(source.cardStates ?? {}).filter(
    ([key]) => isCallKey(id, key) && key !== `file:${callNotesPath(id)}`,
  );
  await changeBoard(files, cwd, move.to, (board) => ({
    ...board,
    calls: [...(board.calls ?? []).filter((entry) => entry.id !== id), call],
    cardStates: { ...board.cardStates, ...Object.fromEntries(states) },
  }));
}

/** Removes the call and its card states from the board it left. */
export const dropMovedCall = (files: ProjectFiles, cwd: string, folder: string, id: string) =>
  changeBoard(files, cwd, folder, (board) => ({
    ...board,
    calls: (board.calls ?? []).filter((call) => call.id !== id),
    cardStates: Object.fromEntries(
      Object.entries(board.cardStates ?? {}).filter(([key]) => !isCallKey(id, key)),
    ),
  }));

/** Removes `move` from the call, which ends the move or cancels one that changed nothing. */
export const clearCallMove = (files: ProjectFiles, cwd: string, folder: string, id: string) =>
  changeBoard(files, cwd, folder, (board) => ({
    ...board,
    calls: (board.calls ?? []).map((call) => {
      if (call.id !== id) return call;
      const { move: _move, ...rest } = call;
      return rest;
    }),
  }));

/** Marks when a take of the call first started. A call already marked keeps its time. */
export const markCallRecorded = (
  files: ProjectFiles,
  cwd: string,
  folder: string,
  id: string,
  recordedAt: string,
) =>
  changeCallList(files, cwd, folder, ({ calls = [] }) => ({
    calls: calls.map((call) =>
      call.id === id && call.recordedAt === undefined ? { ...call, recordedAt } : call,
    ),
  }));

/**
 * Removes a call event and its card state. With `judged`, the call a cleanup found finished, it
 * removes only while the saved call still has that start and that mark, so an edit or a new take since keeps it.
 */
export const removeCall = (
  files: ProjectFiles,
  cwd: string,
  folder: string,
  id: string,
  judged?: Pick<CallEvent, "start" | "recordedAt">,
) =>
  changeCallList(files, cwd, folder, ({ calls = [], cardStates: states = {} }) => {
    const saved = calls.find((call) => call.id === id);
    if (
      judged !== undefined &&
      (saved?.start !== judged.start || saved.recordedAt !== judged.recordedAt)
    ) {
      return { calls, cardStates: states };
    }
    const { [id]: _removed, ...cardStates } = states;
    return { calls: calls.filter((call) => call.id !== id), cardStates };
  });

/** Sets one role's all-boards pick in the board's copy; a board with no copy yet starts from `saved`, the saving client's picks. */
export const changeRoleDefault = (
  files: ProjectFiles,
  cwd: string,
  folder: string,
  role: string,
  target: RoleOverride | null,
  saved: Readonly<Record<string, RoleOverride>>,
) =>
  changeBoard(files, cwd, folder, (board) => ({
    ...board,
    roleDefaults: withPick(board.roleDefaults ?? saved, role, target),
  }));

/** Sets one role's target; null removes it. */
export const changeRoleTarget = (
  files: ProjectFiles,
  cwd: string,
  folder: string,
  role: string,
  target: RoleOverride | null,
) => changeBoard(files, cwd, folder, (board) => withRoleTarget(board, role, target));

/** Records a `role_target` item's result, and its target when applied, in one write. An id already recorded changes nothing. */
export const resolveRoleRequest = (
  files: ProjectFiles,
  cwd: string,
  folder: string,
  id: string,
  resolution: string,
  applied: { readonly role: string; readonly target: RoleOverride | null } | null,
) =>
  changeBoard(files, cwd, folder, (board) =>
    board.roleRequests !== undefined && Object.hasOwn(board.roleRequests, id)
      ? board
      : {
          ...(applied === null ? board : withRoleTarget(board, applied.role, applied.target)),
          roleRequests: { ...board.roleRequests, [id]: resolution },
        },
  );

/** Sets the board's own automatic routing override; null clears it so the board inherits `autoRoutingDefault`. */
export const changeAutoRouting = (
  files: ProjectFiles,
  cwd: string,
  folder: string,
  enabled: boolean | null,
) =>
  changeBoard(files, cwd, folder, (board) => {
    if (enabled === null) {
      const { autoRouting: _cleared, ...rest } = board;
      return rest;
    }
    return { ...board, autoRouting: enabled };
  });

/** Null removes the key so the board defaults to `<owner>/<repo>`. */
export const changeAntigravityProject = (
  files: ProjectFiles,
  cwd: string,
  folder: string,
  project: string | null,
) => changeBoard(files, cwd, folder, (board) => withAntigravityProject(board, project));

/** Updates the board's mirrored copy of the desktop all-boards automatic routing default. */
export const changeAutoRoutingDefault = (
  files: ProjectFiles,
  cwd: string,
  folder: string,
  enabled: boolean,
) =>
  changeBoard(files, cwd, folder, (board) => ({
    ...board,
    autoRoutingDefault: enabled,
  }));

/** Records a `setting_change` item's result, and its board mutation when applied, in one write. An id already recorded changes nothing. */
export const resolveSettingRequest = (
  files: ProjectFiles,
  cwd: string,
  folder: string,
  id: string,
  resolution: string,
  mutate: ((board: Board) => Board) | null,
) =>
  changeBoard(files, cwd, folder, (board) =>
    board.settingRequests !== undefined && Object.hasOwn(board.settingRequests, id)
      ? board
      : {
          ...(mutate === null ? board : mutate(board)),
          settingRequests: { ...board.settingRequests, [id]: resolution },
        },
  );
