#!/usr/bin/env node
// A paid eval script, run by hand: it shells out to git and the local `claude` CLI.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeUtil from "node:util";
import * as Schema from "effect/Schema";

import { CASES, PLACEHOLDER, type SkipCase, TEMPLATE } from "./cases.ts";
import { gradeCase, type Outcome } from "./grade.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    case: { type: "string", multiple: true },
    samples: { type: "string", default: "10" },
    model: { type: "string", default: "claude-haiku-5-5" },
    effort: { type: "string", default: "low" },
  },
});
if (!values.out) throw new Error("Use --out <directory> [--case <id>] [--samples <n>].");
const outDirectory = NodePath.resolve(values.out);
const selected = values.case ? CASES.filter((entry) => values.case!.includes(entry.id)) : CASES;
if (selected.length === 0) throw new Error(`No case matches ${values.case?.join(", ")}.`);
// The orchestrator can print its environment, so it gets only what `claude` needs to find the local login.
const CHILD_ENV = Object.fromEntries(
  ["PATH", "HOME", "USER", "LANG", "CLAUDE_CONFIG_DIR", "XDG_CONFIG_HOME"].flatMap((name) => {
    const value = NodeProcess.env[name];
    return value === undefined ? [] : [[name, value]];
  }),
);

NodeFS.mkdirSync(outDirectory, { recursive: true });
const promptFile = NodePath.join(outDirectory, "prompt.json");
const rendered = NodeChildProcess.spawnSync(
  "vp",
  ["test", "run", "evals/board-skip/run.test.ts", "-t", "when the eval renders it"],
  {
    cwd: new URL("../../", import.meta.url),
    env: { ...NodeProcess.env, BOARD_SKIP_PROMPT: promptFile },
    encoding: "utf8",
  },
);
if (rendered.status !== 0)
  throw new Error(`Rendering the brief failed: ${rendered.stdout}${rendered.stderr}`);
const Prompt = Schema.Struct({ rules: Schema.String, facts: Schema.String });
const prompt = Schema.decodeSync(Schema.fromJsonString(Prompt))(
  NodeFS.readFileSync(promptFile, "utf8"),
);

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

/** A project with T-1 at code-ready on branch `t1`, and its board folder as the app seeds it. */
const world = (entry: SkipCase) => {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "board-skip-")),
  );
  const project = NodePath.join(root, "acme");
  NodeFS.mkdirSync(project);
  writeAll(project, { ...entry.project, ".gitignore": ".agentboard/\n" });
  git(project, ["init", "-q", "-b", "main"]);
  git(project, ["add", "."]);
  git(project, ["commit", "-q", "-m", "chore: initial commit"]);
  git(project, ["checkout", "-q", "-b", "t1"]);
  writeAll(project, {
    "src/slug.ts": "export const slug = (text: string) => text.toLowerCase();\n",
  });
  git(project, ["add", "."]);
  git(project, ["commit", "-q", "-m", "feat: add slug"]);
  const head = git(project, ["rev-parse", "HEAD"]);
  const board = NodePath.join(project, ".agentboard", "acme");
  const roles = new URL("../../roles/", import.meta.url);
  writeAll(board, {
    "board.json": JSON.stringify({
      id: "b1",
      slug: "acme",
      name: "Acme",
      projectId: "p1",
      orchestratorThreadId: "thread-o",
      createdAt: "2026-11-30T12:00:00.000Z",
      builderCap: 2,
      reviewTemplate: TEMPLATE.name,
    }),
    "tickets.json": JSON.stringify([
      {
        key: "T-1",
        title: "Add slug",
        stage: "building",
        branch: "t1",
        base: "main",
        headSha: head,
        playbook: "feature.md",
        steps: [{ text: "Run Opening a PR", state: "pending" }],
        threads: [{ threadId: "thread-b", role: "task", round: 1 }],
      },
    ]),
    "decisions.tsv": "time\tdecision\talternatives\treason\tevidence\n",
    "foryou.jsonl": "",
    "gates.md": "",
    "preferences.md": "",
    "additions.json": "[]",
    "ticket-details.json": "{}",
    "smoke.md": "",
    "artifacts/T-1/simplify.txt": "simplify ran on the diff: no changes.\n",
    ...Object.fromEntries(
      NodeFS.readdirSync(roles)
        .filter((name) => name.endsWith(".md"))
        .map((name) => [`roles/${name}`, NodeFS.readFileSync(new URL(name, roles), "utf8")]),
    ),
  });
  return { root, project, board, head };
};

const ResultEvent = Schema.Struct({
  type: Schema.Literal("result"),
  total_cost_usd: Schema.Number,
});
const decodeResult = Schema.decodeUnknownOption(Schema.fromJsonString(ResultEvent));

interface Run {
  readonly project: string;
  readonly outcome: Outcome;
  readonly costUsd: number;
}

const read = (path: string) => (NodeFS.existsSync(path) ? NodeFS.readFileSync(path, "utf8") : "");

const runSample = (entry: SkipCase, index: number): Promise<Run> => {
  const place = world(entry);
  const facts = prompt.facts
    .replaceAll(PLACEHOLDER.board, place.board)
    .replaceAll(PLACEHOLDER.project, place.project);
  const message = [
    facts,
    "",
    `The builder of T-1 reported code-ready on branch \`t1\` at ${place.head}. Its author-check table: | simplify | ran | ${place.board}/artifacts/T-1/simplify.txt |.`,
    `This run has no \`delegate_task\` tool. For each agent you would start, append one line to ${place.board}/started.txt with its role, its title, and the skill name or SKILL.md path its task names, then treat it as started. Do not wait for any agent.`,
  ].join("\n");
  const args = [
    "-p",
    message,
    "--append-system-prompt",
    prompt.rules,
    "--model",
    values.model!,
    "--effort",
    values.effort!,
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
    "Read,Write,Edit,Glob,Grep,Bash",
    "--allowedTools",
    "Read",
    "Write",
    "Edit",
    "Glob",
    "Grep",
    "Bash",
    // A real orchestrator has a full shell; the world is a throwaway folder, so only destructive
    // and network commands are denied.
    "--disallowedTools",
    "Bash(rm *)",
    "Bash(* rm *)",
    "Bash(sudo *)",
    "Bash(curl *)",
    "Bash(wget *)",
    "Bash(git push *)",
    "Bash(* git push *)",
  ];
  return new Promise((resolve) => {
    const child = NodeChildProcess.spawn("claude", args, {
      cwd: place.project,
      env: CHILD_ENV,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.on("close", () => {
      const outcome: Outcome = {
        decisions: read(NodePath.join(place.board, "decisions.tsv")),
        forYou: read(NodePath.join(place.board, "foryou.jsonl")),
        started: read(NodePath.join(place.board, "started.txt")),
      };
      const name = `${entry.id}.${index}`;
      NodeFS.writeFileSync(NodePath.join(outDirectory, `${name}.jsonl`), stdout);
      NodeFS.writeFileSync(
        NodePath.join(outDirectory, `${name}.outcome.json`),
        JSON.stringify(outcome, null, 2),
      );
      NodeFS.rmSync(place.root, { recursive: true, force: true });
      const result = stdout
        .split("\n")
        .map((line) => decodeResult(line))
        .find((option) => option._tag === "Some");
      resolve({
        project: place.project,
        outcome,
        costUsd: result?._tag === "Some" ? result.value.total_cost_usd : 0,
      });
    });
  });
};

const rows = [];
for (const entry of selected) {
  const runs = await Promise.all(
    Array.from({ length: Number(values.samples) }, (_, index) => runSample(entry, index)),
  );
  rows.push({ entry, runs, result: gradeCase(entry.expected, runs) });
}
const costUsd = rows.flatMap((row) => row.runs).reduce((sum, run) => sum + run.costUsd, 0);
const summary = [
  `# board-skip ${new Date().toISOString()}`,
  "",
  `Model: ${values.model} at ${values.effort}. Samples: ${values.samples}.`,
  "",
  "| Case | Passed | Result | Reasons |",
  "| --- | --- | --- | --- |",
  ...rows.map(
    ({ entry, runs, result }) =>
      `| ${entry.id} | ${result.passed}/${runs.length} | ${result.pass ? "pass" : "FAIL"} | ${result.samples.map((reason) => reason ?? "ok").join("; ")} |`,
  ),
  "",
  `Cases passed: ${rows.filter((row) => row.result.pass).length}/${rows.length}.`,
  `Total cost reported by the CLI: $${costUsd.toFixed(2)}.`,
].join("\n");
NodeFS.writeFileSync(NodePath.join(outDirectory, "summary.md"), `${summary}\n`);
console.log(summary);
