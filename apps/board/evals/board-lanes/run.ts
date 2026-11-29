#!/usr/bin/env node
// A paid eval script, run by hand: it shells out to git and the local `claude` CLI.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeUtil from "node:util";
import * as Schema from "effect/Schema";

import { SYSTEM_TEMPLATE } from "../../src/domain/reviewTemplate.ts";
import { ROLE_SPECS } from "../../src/orchestrator/roleSpecs.ts";
import { CASES, type LaneCase } from "./cases.ts";
import { gradeCase } from "./grade.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    case: { type: "string", multiple: true },
    samples: { type: "string", default: "3" },
    concurrency: { type: "string", default: "4" },
    "role-file": { type: "string" },
  },
});
if (!values.out) throw new Error("Use --out <directory> [--case <id>] [--role-file <file>].");
const outDirectory = NodePath.resolve(values.out);
const sampleCount = Number(values.samples);
const selected = values.case ? CASES.filter((entry) => values.case!.includes(entry.id)) : CASES;
if (selected.length === 0) throw new Error(`No case matches ${values.case?.join(", ")}.`);
const roleNameOf = (entry: LaneCase) =>
  entry.lane === "security-audit" ? "security-reviewer" : "reviewer";
if (values["role-file"] && new Set(selected.map(roleNameOf)).size > 1) {
  throw new Error("--role-file replaces one role, so pick --case ids that all use that role.");
}
const roles = new URL("../../roles/", import.meta.url);
// The lane can print its environment, so it gets only what `claude` needs to find the local login.
const CHILD_ENV = Object.fromEntries(
  ["PATH", "HOME", "USER", "LANG", "CLAUDE_CONFIG_DIR", "XDG_CONFIG_HOME"].flatMap((name) => {
    const value = NodeProcess.env[name];
    return value === undefined ? [] : [[name, value]];
  }),
);

/** The lane as the board starts it: the brief's role per lane, the role's model, and its task. */
const laneOf = (entry: LaneCase) => {
  const lane = SYSTEM_TEMPLATE.lanes.find((candidate) => candidate.skill === entry.lane);
  if (!lane) throw new Error(`${entry.id}: the review template has no ${entry.lane} lane.`);
  const roleName = roleNameOf(entry);
  const role = ROLE_SPECS.find((spec) => spec.name === roleName);
  if (!role) throw new Error(`No role ${roleName} in ROLE_SPECS.`);
  const roleText = NodeFS.readFileSync(
    values["role-file"] ?? new URL(`${roleName}.md`, roles),
    "utf8",
  );
  const run =
    entry.lane === "receipts"
      ? `Run the receipts check: ${lane.runsWhen}. Receipts is a check, not a skill, so load no skill for it.`
      : `Run the \`${lane.skill}\` skill${lane.mode ? ` in ${lane.mode}` : ""}. Load it with the Skill tool.`;
  return { role, roleText, run };
};

// The user's git config could sign commits or run hooks, so each call names its own identity.
const git = (cwd: string, args: ReadonlyArray<string>) => {
  const result = NodeChildProcess.spawnSync(
    "git",
    [
      "-c",
      "user.name=Acme Dev",
      "-c",
      "user.email=dev@acme.test",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      ...args,
    ],
    { cwd, encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
};

const writeAll = (root: string, files: Readonly<Record<string, string>>) => {
  for (const [path, text] of Object.entries(files)) {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, path)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(root, path), text);
  }
};

const world = (entry: LaneCase, roleName: string, roleText: string) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "board-lanes-"));
  const repo = NodePath.join(root, "acme");
  const board = NodePath.join(root, "board");
  const evidence = NodePath.join(board, "artifacts", "T-1");
  NodeFS.mkdirSync(repo);
  writeAll(repo, entry.base);
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "chore: initial commit"]);
  git(repo, ["checkout", "-q", "-b", "change"]);
  writeAll(repo, entry.head);
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", entry.title]);
  const base = git(repo, ["rev-parse", "main"]);
  const head = git(repo, ["rev-parse", "HEAD"]);
  writeAll(board, { [`roles/${roleName}.md`]: roleText });
  const filled = Object.fromEntries(
    Object.entries(entry.evidence ?? {}).map(([name, text]) => [
      name,
      text.replaceAll("{{base}}", base).replaceAll("{{head}}", head),
    ]),
  );
  writeAll(evidence, filled);
  return { root, repo, board, evidence };
};

interface Sample {
  readonly report: string;
  readonly skills: ReadonlyArray<string>;
  readonly costUsd: number;
  readonly tokens: number;
  readonly error?: string;
}

const runSample = (entry: LaneCase, index: number): Promise<Sample> => {
  const { role, roleText, run } = laneOf(entry);
  const place = world(entry, role.name, roleText);
  const task = [
    `Read ${place.board}/roles/${role.name}.md and act as that role.`,
    `You are the \`${entry.lane}\` reviewer lane for the change on branch \`change\` in ${place.repo}. ${run}`,
    "Read the diff with `git diff main...change`. The lane reads the diff and distrusts the pull request body.",
    entry.evidence
      ? `The ticket's evidence folder is ${place.evidence}. The pull request body, when there is one, is its pr-body.md.`
      : "",
    "This ticket has no issue tracker, so skip `read_issue` and the alignment table. Never ask the user.",
  ]
    .filter((line) => line !== "")
    .join("\n");
  const args = [
    "-p",
    task,
    "--model",
    role.model.slug,
    "--effort",
    role.model.effort,
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    "dontAsk",
    "--strict-mcp-config",
    "--settings",
    JSON.stringify({ disableAllHooks: true }),
    "--no-session-persistence",
    "--add-dir",
    place.root,
    "--tools",
    "Read,Grep,Glob,Bash,Skill",
    "--allowedTools",
    "Skill",
    "Read(~/.claude/skills/**)",
    "Bash(git diff *)",
    "Bash(git log *)",
    "Bash(git show *)",
    "Bash(git status *)",
    // Deny wins over every allow rule and the CLI's read-only list. These git forms write files,
    // run commands through config, or read outside the repo.
    "--disallowedTools",
    "Bash(git *--output*)",
    "Bash(git *--no-index*)",
    "Bash(git *--ext-diff*)",
    "Bash(git -c *)",
    "Bash(git * -c *)",
    "Bash(git config *)",
    "Bash(git * config *)",
  ];
  return new Promise((resolve) => {
    const child = NodeChildProcess.spawn("claude", args, {
      cwd: place.repo,
      env: CHILD_ENV,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => {
      NodeFS.writeFileSync(NodePath.join(outDirectory, `${entry.id}.${index}.jsonl`), stdout);
      NodeFS.rmSync(place.root, { recursive: true, force: true });
      resolve(readStream(stdout, code === 0 ? undefined : `claude exited ${code}: ${stderr}`));
    });
  });
};

const StreamEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("assistant"),
    message: Schema.Struct({
      content: Schema.Array(
        Schema.Union([
          Schema.Struct({
            type: Schema.Literal("tool_use"),
            name: Schema.String,
            input: Schema.Struct({ skill: Schema.optional(Schema.String) }),
          }),
          Schema.Struct({ type: Schema.String }),
        ]),
      ),
    }),
  }),
  Schema.Struct({
    type: Schema.Literal("result"),
    is_error: Schema.Boolean,
    result: Schema.optional(Schema.String),
    total_cost_usd: Schema.Number,
    usage: Schema.Record(Schema.String, Schema.Unknown),
  }),
  Schema.Struct({ type: Schema.String }),
]);
const decodeEvent = Schema.decodeUnknownSync(Schema.fromJsonString(StreamEvent));

const TOKEN_FIELDS = [
  "input_tokens",
  "output_tokens",
  "cache_creation_input_tokens",
  "cache_read_input_tokens",
];

/** The report, Skill calls, and usage from `claude -p --output-format stream-json`. */
const readStream = (stdout: string, error: string | undefined): Sample => {
  const events = stdout
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => decodeEvent(line));
  const skills = events.flatMap((event) =>
    "message" in event
      ? event.message.content.flatMap((block) =>
          "name" in block && block.name === "Skill" ? [block.input.skill ?? ""] : [],
        )
      : [],
  );
  const result = events.find((event) => "is_error" in event);
  if (result === undefined)
    return { report: "", skills, costUsd: 0, tokens: 0, error: error ?? "no result event" };
  const tokens = TOKEN_FIELDS.reduce((sum, field) => {
    const value = result.usage[field];
    return sum + (Number.isFinite(value) ? Number(value) : 0);
  }, 0);
  const failed =
    error ?? (result.is_error ? (result.result ?? "the CLI reported an error") : undefined);
  return {
    report: result.result ?? "",
    skills,
    costUsd: result.total_cost_usd,
    tokens,
    ...(failed === undefined ? {} : { error: failed }),
  };
};

const pool = async <T, R>(
  items: ReadonlyArray<T>,
  limit: number,
  work: (item: T) => Promise<R>,
) => {
  const results: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};

NodeFS.mkdirSync(outDirectory, { recursive: true });
const jobs = selected.flatMap((entry) =>
  Array.from({ length: sampleCount }, (_, index) => ({ entry, index })),
);
const done = await pool(jobs, Number(values.concurrency), async ({ entry, index }) => {
  const sample = await runSample(entry, index);
  console.log(`${entry.id}.${index}: ${sample.error ?? `$${sample.costUsd.toFixed(3)}`}`);
  return { entry, sample };
});

const rows = selected.map((entry) => {
  const samples = done.filter((job) => job.entry === entry).map((job) => job.sample);
  const result = gradeCase(
    entry.expected,
    samples.map((sample) => sample.report),
  );
  return { entry, samples, result };
});
const costUsd = done.reduce((sum, job) => sum + job.sample.costUsd, 0);
const tokens = done.reduce((sum, job) => sum + job.sample.tokens, 0);
const summary = [
  `# board-lanes ${new Date().toISOString()}`,
  "",
  `Role file: ${values["role-file"] ?? "roles/ as shipped"}. Samples: ${sampleCount}.`,
  "",
  "| Case | Lane | Kind | Passed | Result | Skills loaded | Reasons |",
  "| --- | --- | --- | --- | --- | --- | --- |",
  ...rows.map(
    ({ entry, samples, result }) =>
      `| ${entry.id} | ${entry.lane} | ${entry.expected.kind} | ${result.passed}/${samples.length} | ${result.pass ? "pass" : "FAIL"} | ${samples.map((sample) => sample.skills.join("+") || "none").join(", ")} | ${result.samples.map((sample, index) => samples[index]?.error ?? sample.reason).join("; ")} |`,
  ),
  "",
  `Cases passed: ${rows.filter((row) => row.result.pass).length}/${rows.length}.`,
  `Total cost reported by the CLI: $${costUsd.toFixed(2)}. Tokens: ${tokens}.`,
].join("\n");
NodeFS.writeFileSync(NodePath.join(outDirectory, "summary.md"), `${summary}\n`);
NodeFS.writeFileSync(
  NodePath.join(outDirectory, "reports.json"),
  JSON.stringify(
    rows.map(({ entry, samples, result }) => ({ id: entry.id, result, samples })),
    null,
    2,
  ),
);
console.log(summary);
