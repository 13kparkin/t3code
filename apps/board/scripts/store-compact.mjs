#!/usr/bin/env node
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export const COMPACT_BYTES = 512 * 1024;
export const HOT_TARGET_BYTES = 256 * 1024;
export const SEGMENT_BYTES = 512 * 1024;
export const STORE_FILES = ["decisions.tsv", "tickets.json", "foryou.jsonl"];
const ARCHIVE_NAMES = {
  "decisions.tsv": ["decisions", ".tsv"],
  "tickets.json": ["tickets", ".jsonl"],
  "foryou.jsonl": ["foryou", ".jsonl"],
};

const MONTH = /^\d{4}-\d{2}/;
const STATUSES = new Set(["open", "held", "resolved"]);
const STUB_KEYS = new Set(["key", "title", "stage"]);
const RENAME_TRIES = 5;
const RETRY_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);

const bytes = (text) => Buffer.byteLength(text);
const asText = (value) => (value === String(value) ? value : undefined);
const isRecord = (value) => value instanceof Object && !Array.isArray(value);
const samePathKey = (path) => {
  const resolved = NodePath.resolve(path).replace(/\\/g, "/");
  return NodePath.sep === "\\" ? resolved.toLowerCase() : resolved;
};
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const namesKey = (text, key) => new RegExp(`(^|[^\\w-])${escapeRegExp(key)}($|[^\\w-])`).test(text);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

let tmpSeq = 0;

export function writeAtomic(file, text, guard = () => {}) {
  const tmp = `${file}.tmp-${process.pid}-${tmpSeq++}`;
  try {
    const mode = (NodeFS.statSync(file, { throwIfNoEntry: false })?.mode ?? 0o666) & 0o777;
    const fd = NodeFS.openSync(tmp, "wx", mode);
    try {
      NodeFS.writeFileSync(fd, text);
      NodeFS.fsyncSync(fd);
    } finally {
      NodeFS.closeSync(fd);
    }
    guard();
    for (let attempt = 1; ; attempt++) {
      try {
        NodeFS.renameSync(tmp, file);
        return;
      } catch (error) {
        if (attempt >= RENAME_TRIES || !RETRY_CODES.has(error.code)) {
          throw error;
        }
        sleep(attempt * 20);
      }
    }
  } catch (error) {
    NodeFS.rmSync(tmp, { force: true });
    throw error;
  }
}

class Changed extends Error {}

function planDecisions(text, tickets, hotBytes) {
  const [header = "", ...rest] = text.split("\n");
  const rows = rest.filter((row) => row !== "");
  const times = rows.map((row) => row.split("\t")[0]);
  const keep = new Set(rows.flatMap((_, index) => (MONTH.test(times[index]) ? [] : [index])));
  for (const ticket of tickets) {
    if (ticket.stage === "merged" || asText(ticket.key) === undefined) continue;
    const pin = rows.findIndex((row) => namesKey(row.split("\t")[1] ?? "", ticket.key));
    if (pin !== -1) keep.add(pin);
  }
  const window = new Set([rows.length - 1]);
  let size =
    bytes(header) +
    1 +
    [...keep, rows.length - 1].reduce((sum, i) => sum + bytes(rows[i] ?? "") + 1, 0);
  for (let index = rows.length - 2; index >= 0; index--) {
    if (keep.has(index)) continue;
    const next = size + bytes(rows[index]) + 1;
    if (next > hotBytes) break;
    window.add(index);
    size = next;
  }
  const cold = rows.flatMap((row, index) =>
    MONTH.test(times[index]) && !window.has(index)
      ? [{ month: times[index].slice(0, 7), line: row }]
      : [],
  );
  const hot = rows.filter((_, index) => keep.has(index) || window.has(index));
  const newline = text.endsWith("\n") ? "\n" : "";
  return { hot: [header, ...hot].join("\n") + newline, cold, header };
}

function listWorktrees(board) {
  try {
    const out = NodeChildProcess.execFileSync("git", ["worktree", "list", "--porcelain"], {
      cwd: board,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const lines = out.split("\n");
    return {
      paths: new Set(
        lines.filter((l) => l.startsWith("worktree ")).map((l) => samePathKey(l.slice(9))),
      ),
      branches: new Set(lines.filter((l) => l.startsWith("branch ")).map((l) => l.slice(7))),
    };
  } catch {
    return null;
  }
}

function planTickets(text, tickets, board) {
  const stubbable = (ticket) =>
    ticket.stage === "merged" && !Object.keys(ticket).every((key) => STUB_KEYS.has(key));
  const worktrees = tickets.some(stubbable) ? listWorktrees(board) : null;
  if (worktrees === null) return { hot: text, cold: [] };
  // shortcut: thread worktrees match by branch only, since thread ids map to paths only in the engine; read the engine's thread list if one is missed.
  const live = (ticket) =>
    (asText(ticket.worktreePath) !== undefined &&
      worktrees.paths.has(samePathKey(ticket.worktreePath))) ||
    (asText(ticket.branch) !== undefined && worktrees.branches.has(`refs/heads/${ticket.branch}`));
  const month = new Date().toISOString().slice(0, 7);
  const cold = [];
  const hot = tickets.map((ticket) => {
    if (!stubbable(ticket) || live(ticket)) return ticket;
    cold.push({ month, line: JSON.stringify(ticket) });
    return { key: ticket.key, title: ticket.title, stage: "merged" };
  });
  if (cold.length === 0) return { hot: text, cold };
  return { hot: JSON.stringify(hot) + (text.endsWith("\n") ? "\n" : ""), cold };
}

const isText = (value) => asText(value) !== undefined;
const filled = (value) => isText(value) && value !== "";
const maybe = (value, test) => value === undefined || value === null || test(value);
const texts = (value) => Array.isArray(value) && value.every(isText);
const CONDITIONS = [
  "ci_green",
  "reviews_fixed",
  "delta_rereviewed",
  "readmes_pass",
  "parent_ready",
  "smoke_named",
];
const isCondition = (value) =>
  isRecord(value) &&
  (value.met === true || value.met === false) &&
  maybe(value.evidence, texts) &&
  maybe(value.note, isText);
const TRACKER_ACTIONS = {
  create: (write) => filled(write.title) && maybe(write.body, isText),
  set_state: (write) => filled(write.key) && filled(write.state),
  comment: (write) => filled(write.key) && filled(write.body),
};
const plain = () => true;
// Mirrors ForYouItem in src/domain/forYou.ts: a line that fails it folds as a status update there.
const KIND_FIELDS = {
  merge_approval: ({ ticket, conditions }) =>
    maybe(ticket, isText) &&
    isRecord(conditions) &&
    CONDITIONS.every((key) => isCondition(conditions[key])) &&
    (conditions.quality_passes === undefined || isCondition(conditions.quality_passes)),
  question: ({ options }) => maybe(options, texts),
  tracker_write: ({ write }) =>
    isRecord(write) &&
    filled(write.tracker) &&
    filled(write.scope) &&
    (Object.hasOwn(TRACKER_ACTIONS, write.action) ? TRACKER_ACTIONS[write.action](write) : false),
  role_target: ({ write }) =>
    isRecord(write) &&
    filled(write.role) &&
    (write.model === null || filled(write.model)) &&
    (write.instanceId === undefined || filled(write.instanceId)) &&
    (write.effort === undefined || filled(write.effort)),
  setting_change: (value) => Object.hasOwn(value, "write"),
  ticket_draft: plain,
  gate: plain,
  read: plain,
  resume: plain,
};

const isItem = (value) =>
  filled(value.id) &&
  Object.hasOwn(KIND_FIELDS, value.kind) &&
  KIND_FIELDS[value.kind](value) &&
  isText(value.title) &&
  isText(value.body) &&
  STATUSES.has(value.status) &&
  isText(value.createdAt) &&
  maybe(value.resolution, isText);

function planForYou(text) {
  const items = new Map();
  const bad = [];
  text.split("\n").forEach((line, at) => {
    if (line.trim() === "") return;
    let value = null;
    try {
      value = JSON.parse(line);
    } catch {}
    const id = isRecord(value) ? asText(value.id) : undefined;
    const known = id === undefined ? undefined : items.get(id);
    if (id !== undefined && isItem(value)) {
      items.set(id, { at: known?.at ?? at, item: value });
    } else if (
      known !== undefined &&
      STATUSES.has(value.status) &&
      maybe(value.resolution, isText)
    ) {
      known.item = {
        ...known.item,
        status: value.status,
        ...(value.resolution === undefined ? {} : { resolution: value.resolution }),
      };
    } else {
      bad.push({ at, line });
    }
  });
  const cold = [];
  const hot = [...bad];
  for (const { at, item } of items.values()) {
    const line = JSON.stringify(item);
    if (item.status === "resolved" && MONTH.test(item.createdAt)) {
      cold.push({ month: item.createdAt.slice(0, 7), line });
    } else {
      hot.push({ at, line });
    }
  }
  hot.sort((a, b) => a.at - b.at);
  return { hot: hot.map(({ line }) => `${line}\n`).join(""), cold };
}

function writeArchive(archive, kind, ext, header, cold, segmentBytes) {
  NodeFS.mkdirSync(archive, { recursive: true });
  const name = new RegExp(`^${kind}-(\\d{4}-\\d{2})(?:-(\\d+))?\\${ext}$`);
  const segments = new Map();
  const archived = new Map();
  for (const file of NodeFS.readdirSync(archive)) {
    const match = name.exec(file);
    if (match === null) continue;
    const text = NodeFS.readFileSync(NodePath.join(archive, file), "utf8");
    for (const line of text.split("\n")) archived.set(line, (archived.get(line) ?? 0) + 1);
    const number = Number(match[2] ?? 1);
    const last = segments.get(match[1]);
    if (last === undefined || number > last.number) segments.set(match[1], { number, text });
  }
  const base = header === null ? "" : `${header}\n`;
  const months = [...new Set(cold.map(({ month }) => month))].sort();
  for (const month of months) {
    let { number, text } = segments.get(month) ?? { number: 1, text: base };
    if (text !== "" && !text.endsWith("\n")) text += "\n";
    let changed = false;
    const flush = () => {
      if (!changed) return;
      const suffix = number === 1 ? "" : `-${number}`;
      writeAtomic(NodePath.join(archive, `${kind}-${month}${suffix}${ext}`), text);
    };
    for (const { line } of cold.filter((record) => record.month === month)) {
      const copies = archived.get(line) ?? 0;
      // An archived copy is a pinned row or one a crashed run wrote before its hot rename.
      if (copies > 0) {
        archived.set(line, copies - 1);
        continue;
      }
      if (text !== base && bytes(text) + bytes(line) + 1 > segmentBytes) {
        flush();
        number++;
        text = base;
      }
      text += `${line}\n`;
      changed = true;
    }
    flush();
  }
}

export function compact(board, options = {}) {
  const {
    check = false,
    compactBytes = COMPACT_BYTES,
    hotBytes = HOT_TARGET_BYTES,
    segmentBytes = SEGMENT_BYTES,
  } = options;
  if (!NodeFS.statSync(board, { throwIfNoEntry: false })?.isDirectory()) {
    return { code: 1, lines: [`${board} is not a folder`] };
  }
  const files = new Map();
  for (const file of STORE_FILES) {
    const path = NodePath.join(board, file);
    const stat = NodeFS.statSync(path, { throwIfNoEntry: false });
    if (stat === undefined) continue;
    files.set(file, { path, stat, text: check ? "" : NodeFS.readFileSync(path, "utf8") });
  }
  if (check) {
    return {
      code: 0,
      lines: STORE_FILES.map((file) => {
        const size = files.get(file)?.stat.size;
        if (size === undefined) return `${file} missing`;
        return `${file} ${size} B ${size >= compactBytes ? "compact" : "ok"}`;
      }),
    };
  }
  let tickets = [];
  if (files.has("tickets.json")) {
    try {
      tickets = JSON.parse(files.get("tickets.json").text);
    } catch {
      tickets = null;
    }
    if (!Array.isArray(tickets) || !tickets.every(isRecord)) {
      return { code: 1, lines: ["tickets.json is not a JSON array of tickets; nothing written"] };
    }
  }

  const archive = NodePath.join(board, "archive");
  const stale = (dir, test) => {
    for (const file of NodeFS.readdirSync(dir)) {
      if (test(file)) NodeFS.rmSync(NodePath.join(dir, file), { force: true });
    }
  };
  stale(board, (file) => STORE_FILES.some((store) => file.startsWith(`${store}.tmp-`)));
  if (NodeFS.existsSync(archive)) stale(archive, (file) => file.includes(".tmp-"));

  const lines = [];
  for (const [file, { path, stat, text }] of files) {
    if (stat.size < compactBytes) continue;
    const [kind, ext] = ARCHIVE_NAMES[file];
    const plan =
      file === "decisions.tsv"
        ? planDecisions(text, tickets, hotBytes)
        : file === "tickets.json"
          ? planTickets(text, tickets, board)
          : planForYou(text);
    if (plan.hot === text && plan.cold.length === 0) continue;
    writeArchive(archive, kind, ext, plan.header ?? null, plan.cold, segmentBytes);
    try {
      writeAtomic(path, plan.hot, () => {
        const now = NodeFS.statSync(path, { throwIfNoEntry: false });
        if (now?.size !== stat.size || now.mtimeMs !== stat.mtimeMs) {
          throw new Changed(`${file} changed while compacting; archive written, run again`);
        }
      });
    } catch (error) {
      if (!(error instanceof Changed)) throw error;
      return { code: 75, lines: [...lines, error.message] };
    }
    const after = bytes(plan.hot);
    lines.push(`${file} ${stat.size} B -> ${after} B, ${plan.cold.length} to archive/`);
    if (after > hotBytes) {
      lines.push(
        `warning: ${file} is still ${after} B, over ${hotBytes} B: pinned or live records stay`,
      );
    }
  }
  return { code: 0, lines };
}

if (process.argv[1] === NodeURL.fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const [board, flag] = args;
  if (board === undefined || args.length > 2 || (flag !== undefined && flag !== "--check")) {
    console.error("usage: store-compact.mjs <board folder> [--check]");
    process.exit(2);
  }
  try {
    const { code, lines } = compact(board, { check: flag === "--check" });
    for (const line of lines) (code === 0 ? console.log : console.error)(line);
    process.exit(code);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
