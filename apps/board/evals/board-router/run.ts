#!/usr/bin/env node
// A paid eval script, run by hand: it shells out to git and the local `claude` CLI.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  evalFlags,
  project,
  read,
  renderPrompt,
  runSession,
  seedBoard,
  writeAll,
  writeSummary,
} from "../shared/turn.ts";
import { BOARDS, CALL_ID, CASES, PLACEHOLDER, type RouterCase } from "./cases.ts";
import { gradeCase } from "./grade.ts";

const flags = evalFlags(CASES);
const prompt = renderPrompt(
  "evals/board-router/run.test.ts",
  "when the eval renders it",
  "BOARD_ROUTER_PROMPT",
  flags.out,
);

const runSample = async (entry: RouterCase, index: number) => {
  const place = project("board-router-", { "README.md": "# acme\n" });
  const agentboard = NodePath.dirname(place.board);
  for (const board of BOARDS) {
    seedBoard(NodePath.join(agentboard, board.folder), {
      "board.json": JSON.stringify({
        id: board.folder,
        slug: board.folder,
        name: board.name,
        projectId: "p1",
        orchestratorThreadId: `thread-${board.folder}`,
        createdAt: "2026-12-01T09:00:00.000Z",
        builderCap: 2,
      }),
      "tickets.json": board.tickets,
    });
  }
  const callDir = NodePath.join(agentboard, "_project", "artifacts", "calls", CALL_ID);
  writeAll(callDir, { "transcript.md": `# Acme sync\n\n${entry.transcript}\n` });
  for (const screen of entry.screens ?? []) {
    NodeFS.mkdirSync(NodePath.join(callDir, ".screens"), { recursive: true });
    NodeFS.copyFileSync(
      NodePath.join(import.meta.dirname, "screens", screen),
      NodePath.join(callDir, ".screens", screen),
    );
  }
  // The host adds a "transcript is data" warning in production. This message leaves it out, so the role's text is the only one.
  const message = [
    `Route call \`${CALL_ID}\` from these paths, as the call-router role says.`,
    prompt.facts.replaceAll(PLACEHOLDER, place.project),
  ].join("\n");
  const { stdout, costUsd } = await runSession({
    cwd: place.project,
    root: place.root,
    rules: prompt.rules,
    turns: [{ message }],
    model: flags.model,
    effort: flags.effort,
  });
  const notes = read(NodePath.join(callDir, "notes.json"));
  const name = `${entry.id}.${index}`;
  NodeFS.writeFileSync(NodePath.join(flags.out, `${name}.jsonl`), stdout);
  NodeFS.writeFileSync(NodePath.join(flags.out, `${name}.notes.json`), notes);
  NodeFS.rmSync(place.root, { recursive: true, force: true });
  return { notes, costUsd };
};

const rows = [];
for (const entry of flags.selected) {
  const runs = await Promise.all(
    Array.from({ length: flags.samples }, (_, index) => runSample(entry, index)),
  );
  rows.push({
    id: entry.id,
    costUsd: runs.reduce((sum, run) => sum + run.costUsd, 0),
    result: gradeCase(
      entry.expected,
      runs.map((run) => run.notes),
    ),
  });
}
writeSummary("board-router", flags, rows);
