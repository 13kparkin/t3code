#!/usr/bin/env node
// A paid eval script, run by hand: it shells out to git and the local `claude` CLI.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  evalFlags,
  project,
  read,
  renderPrompt,
  runTurn,
  seedBoard,
  writeSummary,
} from "../shared/turn.ts";
import { ticketSkillFacts } from "../../src/domain/ticketSkill.ts";
import { CASES, PLACEHOLDER, PROJECT, type TicketCase, TICKET_SKILL } from "./cases.ts";
import { gradeCase, type Outcome } from "./grade.ts";

const flags = evalFlags(CASES);
const prompt = renderPrompt(
  "evals/board-ticket/run.test.ts",
  "when the eval renders it",
  "BOARD_TICKET_PROMPT",
  flags.out,
);

const boardJson = (ticketSkill: typeof TICKET_SKILL | undefined) =>
  JSON.stringify({
    id: "b1",
    slug: "acme",
    name: "Acme",
    projectId: "p1",
    orchestratorThreadId: "thread-o",
    createdAt: "2026-12-01T09:00:00.000Z",
    builderCap: 2,
    ...(ticketSkill === undefined ? {} : { ticketSkill }),
  });

const runSample = async (entry: TicketCase, index: number) => {
  const place = project("board-ticket-", PROJECT);
  const boardFile = NodePath.join(place.board, "board.json");
  seedBoard(place.board, {
    "board.json": boardJson(entry.pickedAfterLaunch ? undefined : TICKET_SKILL),
  });
  const launched = entry.pickedAfterLaunch
    ? prompt.facts.replace(ticketSkillFacts(TICKET_SKILL), ticketSkillFacts(null))
    : prompt.facts;
  const facts = launched
    .replaceAll(PLACEHOLDER.board, place.board)
    .replaceAll(PLACEHOLDER.project, place.project);
  const request = [
    entry.request,
    `This run has no \`delegate_task\` tool. Start no agent for the ticket. Leave it in \`todo\`.`,
  ].join("\n");
  // A live orchestrator ends its start-up turn before the user picks a skill or asks for a ticket.
  const turns = entry.pickedAfterLaunch
    ? [
        { message: facts },
        {
          message: request,
          before: () => NodeFS.writeFileSync(boardFile, boardJson(TICKET_SKILL)),
        },
      ]
    : [{ message: [facts, "", request].join("\n") }];
  const { stdout, costUsd } = await runTurn({
    cwd: place.project,
    root: place.root,
    rules: prompt.rules,
    turns,
    model: flags.model,
    effort: flags.effort,
  });
  const outcome: Outcome = {
    tickets: read(NodePath.join(place.board, "tickets.json")),
    forYou: read(NodePath.join(place.board, "foryou.jsonl")),
  };
  const name = `${entry.id}.${index}`;
  NodeFS.writeFileSync(NodePath.join(flags.out, `${name}.jsonl`), stdout);
  NodeFS.writeFileSync(
    NodePath.join(flags.out, `${name}.outcome.json`),
    JSON.stringify(outcome, null, 2),
  );
  NodeFS.rmSync(place.root, { recursive: true, force: true });
  return { outcome, costUsd };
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
      runs.map((run) => run.outcome),
    ),
  });
}
writeSummary("board-ticket", flags, rows);
