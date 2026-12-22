import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";

import { compact, writeAtomic } from "./store-compact.mjs";

const LIMITS = { compactBytes: 4096, hotBytes: 2048, segmentBytes: 3000 };
const HEADER = "time\tdecision\twhy";
const PAD = "x".repeat(60);

const decisionRow = (day, index, text = `step ${index}`) =>
  `2026-${day}T10:${String(index % 60).padStart(2, "0")}:00Z\t${text}\t${PAD} ${index}`;

const item = (id, status, createdAt = "2026-11-02T00:00:00Z") => ({
  id,
  kind: "question",
  title: `q ${id} ${PAD}`,
  body: PAD,
  status,
  createdAt,
});

function board(files) {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "store-compact-test-"));
  for (const [name, text] of Object.entries(files))
    NodeFS.writeFileSync(NodePath.join(dir, name), text);
  return dir;
}

function snapshot(dir) {
  const out = {};
  const walk = (sub) => {
    for (const entry of NodeFS.readdirSync(NodePath.join(dir, sub), { withFileTypes: true })) {
      const rel = NodePath.join(sub, entry.name);
      if (entry.name === ".git") continue;
      if (entry.isDirectory()) walk(rel);
      else out[rel] = NodeFS.readFileSync(NodePath.join(dir, rel), "utf8");
    }
  };
  walk("");
  return out;
}

const segmentKey = (name) => name.replace(/(\d{4}-\d{2})\./, "$1-1.");
const archived = (dir, prefix) => {
  const archive = NodePath.join(dir, "archive");
  if (!NodeFS.existsSync(archive)) return [];
  return NodeFS.readdirSync(archive)
    .filter((name) => name.startsWith(prefix))
    .sort((a, b) => segmentKey(a).localeCompare(segmentKey(b), "en", { numeric: true }))
    .map((name) => NodePath.join(archive, name));
};
const lines = (path) =>
  NodeFS.readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line !== "");

const decisionRecords = (dir) => [
  ...new Set([
    ...lines(NodePath.join(dir, "decisions.tsv")).slice(1),
    ...archived(dir, "decisions-").flatMap((p) => lines(p).slice(1)),
  ]),
];
const decisionsText = (rows) => [HEADER, ...rows].join("\n") + "\n";
const tickets = (list) => JSON.stringify(list) + "\n";
const glanceOrigin = (text, key) =>
  text
    .split("\n")
    .slice(1)
    .map((row) => row.split("\t")[1] ?? "")
    .find((cell) => new RegExp(`(^|[^\\w-])${key}($|[^\\w-])`).test(cell));

function fullBoard() {
  const rows = [decisionRow("11-01", 0, "opened T-7")];
  for (let i = 1; i < 40; i++) rows.push(decisionRow("11-03", i));
  for (let i = 40; i < 60; i++) rows.push(decisionRow("12-01", i));
  const ticketList = [{ key: "T-7", title: "live", stage: "building" }];
  for (let i = 0; i < 30; i++) {
    ticketList.push({
      key: `T-${100 + i}`,
      title: `done ${i}`,
      stage: "merged",
      notes: PAD.repeat(2),
    });
  }
  ticketList.push({ key: "T-9", title: "dropped", stage: "off_path", notes: PAD });
  const forYou = [];
  for (let i = 0; i < 40; i++) forYou.push(JSON.stringify(item(`r${i}`, "resolved")));
  forYou.push(JSON.stringify(item("o1", "open")), JSON.stringify(item("o2", "open")));
  const dir = board({
    "decisions.tsv": decisionsText(rows),
    "tickets.json": tickets(ticketList),
    "foryou.jsonl": forYou.join("\n") + "\n",
  });
  NodeChildProcess.execFileSync("git", ["init", "-q", dir]);
  return dir;
}

function withRename(fake, run) {
  const original = NodeFS.default.renameSync;
  NodeFS.default.renameSync = (from, to) => fake(original, from, to);
  NodeModule.syncBuiltinESMExports();
  try {
    return run();
  } finally {
    NodeFS.default.renameSync = original;
    NodeModule.syncBuiltinESMExports();
  }
}

NodeTest.describe("store-compact", () => {
  NodeTest.it(
    "Given a board over the limit, when compacted, then archive plus hot hold every record once and a rerun changes no byte",
    () => {
      const dir = fullBoard();
      const before = snapshot(dir);
      const first = compact(dir, LIMITS);
      NodeAssert.equal(first.code, 0, first.lines.join("\n"));
      NodeAssert.equal(first.lines.filter((l) => l.includes("to archive/")).length, 3);

      const hotRows = lines(NodePath.join(dir, "decisions.tsv")).slice(1);
      const all = before["decisions.tsv"].split("\n").filter(Boolean).slice(1);
      NodeAssert.deepEqual(decisionRecords(dir).toSorted(), all.toSorted());
      NodeAssert.equal(hotRows.at(-1), all.at(-1));
      NodeAssert.ok(
        Buffer.byteLength(NodeFS.readFileSync(NodePath.join(dir, "decisions.tsv"))) <= 2048,
      );

      const ids = (text) =>
        text
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l).id);
      const hotIds = ids(NodeFS.readFileSync(NodePath.join(dir, "foryou.jsonl"), "utf8"));
      NodeAssert.deepEqual(hotIds, ["o1", "o2"]);
      NodeAssert.deepEqual(
        archived(dir, "foryou-").flatMap((p) => lines(p).map((l) => JSON.parse(l).id)),
        Array.from({ length: 40 }, (_, i) => `r${i}`),
      );

      const hotTickets = JSON.parse(
        NodeFS.readFileSync(NodePath.join(dir, "tickets.json"), "utf8"),
      );
      const coldTickets = archived(dir, "tickets-").flatMap((p) =>
        lines(p).map((l) => JSON.parse(l)),
      );
      NodeAssert.deepEqual(
        hotTickets.map((t) => t.key),
        JSON.parse(before["tickets.json"]).map((t) => t.key),
      );
      NodeAssert.deepEqual(
        coldTickets,
        JSON.parse(before["tickets.json"]).filter((t) => t.stage === "merged"),
      );

      const after = snapshot(dir);
      const second = compact(dir, LIMITS);
      NodeAssert.deepEqual(second, { code: 0, lines: [] });
      NodeAssert.deepEqual(snapshot(dir), after);
    },
  );

  NodeTest.it(
    "Given identical decision rows, when compacted after a crash before the hot rename, then every copy is archived once",
    () => {
      const twin = decisionRow("11-03", 0, "same decision");
      const rows = [
        twin,
        twin,
        twin,
        ...Array.from({ length: 60 }, (_, i) => decisionRow("12-05", i + 1)),
      ];
      const dir = board({ "decisions.tsv": decisionsText(rows) });
      let failed = false;
      NodeAssert.throws(() =>
        withRename(
          (rename, from, to) => {
            if (!failed && to.endsWith("decisions.tsv")) {
              failed = true;
              throw Object.assign(new Error("crash"), { code: "EIO" });
            }
            return rename(from, to);
          },
          () => compact(dir, LIMITS),
        ),
      );
      NodeAssert.equal(compact(dir, LIMITS).code, 0);
      const copies = [...archived(dir, "decisions-"), NodePath.join(dir, "decisions.tsv")]
        .flatMap(lines)
        .filter((line) => line === twin).length;
      NodeAssert.equal(copies, 3);
    },
  );

  NodeTest.it(
    "Given the hot rename fails once after the archive writes, when run again, then the bytes equal a clean single run",
    () => {
      const crashed = fullBoard();
      const clean = board({});
      NodeFS.cpSync(crashed, clean, { recursive: true });
      let failed = false;
      NodeAssert.throws(() =>
        withRename(
          (rename, from, to) => {
            if (!failed && to.endsWith("decisions.tsv")) {
              failed = true;
              throw Object.assign(new Error("crash"), { code: "EIO" });
            }
            return rename(from, to);
          },
          () => compact(crashed, LIMITS),
        ),
      );
      NodeAssert.ok(archived(crashed, "decisions-").length > 0);
      NodeAssert.equal(compact(crashed, LIMITS).code, 0);
      NodeAssert.equal(compact(clean, LIMITS).code, 0);
      NodeAssert.deepEqual(snapshot(crashed), snapshot(clean));
    },
  );

  NodeTest.it(
    "Given a line appended to a hot file mid-run, when compacted, then it exits 75 keeping the line and a rerun loses nothing",
    () => {
      const dir = fullBoard();
      const decisions = NodePath.join(dir, "decisions.tsv");
      const appended = decisionRow("12-09", 99, "late append");
      const original = lines(decisions).slice(1);
      let appendedOnce = false;
      const result = withRename(
        (rename, from, to) => {
          if (!appendedOnce && to.includes("archive")) {
            appendedOnce = true;
            NodeFS.appendFileSync(decisions, `${appended}\n`);
          }
          return rename(from, to);
        },
        () => compact(dir, LIMITS),
      );
      NodeAssert.equal(result.code, 75);
      NodeAssert.ok(lines(decisions).includes(appended));
      NodeAssert.ok(archived(dir, "decisions-").length > 0);
      NodeAssert.equal(compact(dir, LIMITS).code, 0);
      NodeAssert.equal(lines(decisions).at(-1), appended);
      NodeAssert.deepEqual(decisionRecords(dir).toSorted(), [...original, appended].toSorted());
    },
  );

  NodeTest.it(
    "Given --check, when run, then it prints compact or ok per file and writes nothing",
    () => {
      const dir = fullBoard();
      NodeFS.writeFileSync(NodePath.join(dir, "tickets.json"), "[]\n");
      NodeFS.rmSync(NodePath.join(dir, "foryou.jsonl"));
      const before = snapshot(dir);
      const result = compact(dir, { ...LIMITS, check: true });
      NodeAssert.equal(result.code, 0);
      NodeAssert.match(result.lines[0], /^decisions\.tsv \d+ B compact$/);
      NodeAssert.equal(result.lines[1], "tickets.json 3 B ok");
      NodeAssert.equal(result.lines[2], "foryou.jsonl missing");
      NodeAssert.deepEqual(snapshot(dir), before);
    },
  );

  NodeTest.it(
    "Given many cold rows in one month, when compacted, then segments roll over under the cap with a header each and a rerun dedupes them",
    () => {
      const rows = Array.from({ length: 120 }, (_, i) => decisionRow("11-04", i));
      const dir = board({ "decisions.tsv": decisionsText(rows) });
      NodeAssert.equal(compact(dir, LIMITS).code, 0);
      const segments = archived(dir, "decisions-2026-11");
      NodeAssert.ok(segments.some((p) => p.endsWith("decisions-2026-11-2.tsv")));
      for (const path of segments) {
        NodeAssert.ok(NodeFS.statSync(path).size <= LIMITS.segmentBytes);
        NodeAssert.equal(lines(path)[0], HEADER);
      }
      const archivedSnapshot = snapshot(dir);
      NodeFS.writeFileSync(NodePath.join(dir, "decisions.tsv"), decisionsText(rows));
      NodeAssert.equal(compact(dir, LIMITS).code, 0);
      NodeAssert.deepEqual(snapshot(dir), archivedSnapshot);
    },
  );

  NodeTest.it(
    "Given rename fails with EPERM then EBUSY, when writing, then it retries; always EPERM throws and leaves no temp file",
    () => {
      const dir = board({ "foryou.jsonl": "old\n" });
      const target = NodePath.join(dir, "foryou.jsonl");
      const codes = ["EPERM", "EBUSY"];
      withRename(
        (rename, from, to) => {
          const code = codes.shift();
          if (code !== undefined) throw Object.assign(new Error(code), { code });
          return rename(from, to);
        },
        () => writeAtomic(target, "new\n"),
      );
      NodeAssert.deepEqual(snapshot(dir), { "foryou.jsonl": "new\n" });
      NodeAssert.throws(
        () =>
          withRename(
            () => {
              throw Object.assign(new Error("EPERM"), { code: "EPERM" });
            },
            () => writeAtomic(target, "newer\n"),
          ),
        { code: "EPERM" },
      );
      NodeAssert.deepEqual(snapshot(dir), { "foryou.jsonl": "new\n" });
    },
  );

  NodeTest.it(
    "Given live tickets named only by old rows, when compacted, then those rows stay hot and every live ticket's origin is unchanged",
    () => {
      const rows = [
        decisionRow("11-01", 0, "opened T-1"),
        decisionRow("11-01", 1, "opened T-10 after T-1"),
      ];
      for (let i = 2; i < 80; i++)
        rows.push(decisionRow("11-05", i, i === 40 ? "T-2 started" : `step ${i}`));
      const ticketList = [
        { key: "T-1", title: "a", stage: "building" },
        { key: "T-10", title: "b", stage: "off_path" },
        { key: "T-2", title: "c", stage: "review" },
      ];
      const text = decisionsText(rows);
      const dir = board({ "decisions.tsv": text, "tickets.json": tickets(ticketList) });
      NodeAssert.equal(compact(dir, LIMITS).code, 0);
      const hot = NodeFS.readFileSync(NodePath.join(dir, "decisions.tsv"), "utf8");
      NodeAssert.ok(hot.includes(rows[0]) && hot.includes(rows[1]) && hot.includes(rows[40]));
      for (const { key } of ticketList)
        NodeAssert.equal(glanceOrigin(hot, key), glanceOrigin(text, key));
      NodeAssert.ok(archived(dir, "decisions-").some((p) => lines(p).includes(rows[0])));
    },
  );

  NodeTest.it(
    "Given merged tickets with live worktrees, when compacted, then those stay whole and the rest become archived stubs",
    () => {
      const dir = board({});
      const git = (...args) =>
        NodeChildProcess.execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" });
      git("init", "-q", "-b", "main");
      git(
        "-c",
        "user.email=t@t",
        "-c",
        "user.name=t",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "init",
      );
      const pathTree = `${dir}-wt-path`;
      const branchTree = `${dir}-wt-branch`;
      git("worktree", "add", "-q", "-b", "other", pathTree);
      git("worktree", "add", "-q", "-b", "feat/b", branchTree);
      const big = PAD.repeat(20);
      const ticketList = [
        { key: "T-1", title: "path", stage: "merged", worktreePath: `${pathTree}/`, notes: big },
        {
          key: "T-2",
          title: "branch",
          stage: "merged",
          branch: "feat/b",
          worktreePath: "/gone",
          notes: big,
        },
        {
          key: "T-3",
          title: "gone",
          stage: "merged",
          worktreePath: "/gone",
          branch: "gone",
          notes: big,
        },
        { key: "T-4", title: "live", stage: "building", notes: big },
        { key: "T-5", title: "off", stage: "off_path", notes: big },
        { key: "T-6", title: "stub", stage: "merged" },
      ];
      NodeFS.writeFileSync(NodePath.join(dir, "tickets.json"), tickets(ticketList));
      NodeAssert.equal(compact(dir, { ...LIMITS, compactBytes: 1000 }).code, 0);
      const hot = JSON.parse(NodeFS.readFileSync(NodePath.join(dir, "tickets.json"), "utf8"));
      NodeAssert.deepEqual(hot, [
        ticketList[0],
        ticketList[1],
        { key: "T-3", title: "gone", stage: "merged" },
        ticketList[3],
        ticketList[4],
        ticketList[5],
      ]);
      NodeAssert.match(archived(dir, "tickets-")[0], /tickets-\d{4}-\d{2}\.jsonl$/);
      NodeAssert.deepEqual(
        lines(archived(dir, "tickets-")[0]).map((l) => JSON.parse(l)),
        [ticketList[2]],
      );
      for (const tree of [pathTree, branchTree])
        NodeFS.rmSync(tree, { recursive: true, force: true });
    },
  );

  NodeTest.it(
    "Given For you lines, when folded, then first-seen order, updates and bad lines are kept and resolved ids are archived",
    () => {
      const fill = Array.from({ length: 30 }, (_, i) => JSON.stringify(item(`r${i}`, "resolved")));
      const source = [
        JSON.stringify(item("b", "open")),
        "not json",
        JSON.stringify(item("a", "open")),
        JSON.stringify({ id: "a", status: "held", resolution: "waiting" }),
        JSON.stringify({ id: "ghost", status: "resolved" }),
        JSON.stringify({ ...item("b", "open"), title: "b replaced" }),
        JSON.stringify(item("c", "open")),
        JSON.stringify({ id: "c", status: "resolved" }),
        JSON.stringify(item("odd", "resolved", "soon")),
        ...fill,
      ];
      const dir = board({ "foryou.jsonl": source.join("\n") + "\n" });
      NodeAssert.equal(compact(dir, LIMITS).code, 0);
      const hot = lines(NodePath.join(dir, "foryou.jsonl"));
      NodeAssert.deepEqual(hot, [
        JSON.stringify({ ...item("b", "open"), title: "b replaced" }),
        "not json",
        JSON.stringify({ ...item("a", "held"), resolution: "waiting" }),
        JSON.stringify({ id: "ghost", status: "resolved" }),
        JSON.stringify(item("odd", "resolved", "soon")),
      ]);
      const cold = archived(dir, "foryou-").flatMap((p) => lines(p).map((l) => JSON.parse(l).id));
      NodeAssert.deepEqual(cold, ["c", ...fill.map((l) => JSON.parse(l).id)]);
    },
  );

  NodeTest.it(
    "Given a line the app reads as a status update, when folded, then the earlier full item keeps its fields",
    () => {
      const approval = {
        ...item("m", "open"),
        kind: "merge_approval",
        conditions: Object.fromEntries(
          [
            "ci_green",
            "reviews_fixed",
            "delta_rereviewed",
            "readmes_pass",
            "parent_ready",
            "smoke_named",
          ].map((key) => [key, { met: true, evidence: ["/a"], note: "ok" }]),
        ),
      };
      const fill = Array.from({ length: 30 }, (_, i) => JSON.stringify(item(`r${i}`, "resolved")));
      const source = [
        JSON.stringify(approval),
        JSON.stringify({ ...item("m", "held"), kind: "merge_approval" }),
        JSON.stringify(item("n", "open")),
        JSON.stringify({ id: "n", status: "resolved", resolution: "x" }),
        JSON.stringify({ id: "n", status: "open", resolution: null }),
        JSON.stringify({ ...item("s", "open"), kind: "setting_change", write: { key: "x" } }),
        JSON.stringify({ ...item("s", "held"), kind: "setting_change" }),
        ...fill,
      ];
      const dir = board({ "foryou.jsonl": source.join("\n") + "\n" });
      NodeAssert.equal(compact(dir, LIMITS).code, 0);
      NodeAssert.deepEqual(lines(NodePath.join(dir, "foryou.jsonl")), [
        JSON.stringify({ ...approval, status: "held" }),
        JSON.stringify({ ...item("n", "open"), resolution: null }),
        JSON.stringify({ ...item("s", "held"), kind: "setting_change", write: { key: "x" } }),
      ]);
    },
  );

  NodeTest.it(
    "Given tickets.json that is not an array, when compacted, then it exits 1 and writes nothing",
    () => {
      const dir = fullBoard();
      NodeFS.writeFileSync(NodePath.join(dir, "tickets.json"), '{"key":"T-1"}');
      NodeFS.writeFileSync(NodePath.join(dir, "decisions.tsv.tmp-1-0"), "stale");
      const before = snapshot(dir);
      NodeAssert.equal(compact(dir, LIMITS).code, 1);
      NodeAssert.deepEqual(snapshot(dir), before);
    },
  );
});
