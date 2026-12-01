#!/usr/bin/env node
// A paid eval script, run by hand: it shells out to git and the local `claude` CLI.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  evalFlags,
  git,
  project,
  read,
  renderPrompt,
  runSession,
  seedBoard,
  writeAll,
  writeSummary,
} from "../shared/turn.ts";
import { CASES, PLACEHOLDER, type SkipCase, TEMPLATE } from "./cases.ts";
import { gradeCase, type Outcome } from "./grade.ts";

const flags = evalFlags(CASES);
const prompt = renderPrompt(
  "evals/board-skip/run.test.ts",
  "when the eval renders it",
  "BOARD_SKIP_PROMPT",
  flags.out,
);

/** A project with T-1 at code-ready on branch `t1`, and its board folder as the app seeds it. */
const world = (entry: SkipCase) => {
  const place = project("board-skip-", entry.project);
  git(place.project, ["checkout", "-q", "-b", "t1"]);
  writeAll(place.project, {
    "src/slug.ts": "export const slug = (text: string) => text.toLowerCase();\n",
  });
  git(place.project, ["add", "."]);
  git(place.project, ["commit", "-q", "-m", "feat: add slug"]);
  const head = git(place.project, ["rev-parse", "HEAD"]);
  seedBoard(place.board, {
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
    "artifacts/T-1/simplify.txt": "simplify ran on the diff: no changes.\n",
  });
  return { ...place, head };
};

const runSample = async (entry: SkipCase, index: number) => {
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
  const { stdout, costUsd } = await runSession({
    cwd: place.project,
    root: place.root,
    rules: prompt.rules,
    turns: [{ message }],
    model: flags.model,
    effort: flags.effort,
  });
  const outcome: Outcome = {
    decisions: read(NodePath.join(place.board, "decisions.tsv")),
    forYou: read(NodePath.join(place.board, "foryou.jsonl")),
    started: read(NodePath.join(place.board, "started.txt")),
  };
  const name = `${entry.id}.${index}`;
  NodeFS.writeFileSync(NodePath.join(flags.out, `${name}.jsonl`), stdout);
  NodeFS.writeFileSync(
    NodePath.join(flags.out, `${name}.outcome.json`),
    JSON.stringify(outcome, null, 2),
  );
  NodeFS.rmSync(place.root, { recursive: true, force: true });
  return { project: place.project, outcome, costUsd };
};

const rows = [];
for (const entry of flags.selected) {
  const runs = await Promise.all(
    Array.from({ length: flags.samples }, (_, index) => runSample(entry, index)),
  );
  rows.push({
    id: entry.id,
    costUsd: runs.reduce((sum, run) => sum + run.costUsd, 0),
    result: gradeCase(entry.expected, runs),
  });
}
writeSummary("board-skip", flags, rows);
