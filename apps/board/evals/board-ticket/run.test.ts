import * as NodeFS from "node:fs";
import * as NodeProcess from "node:process";
import { expect, it } from "vite-plus/test";

import { SYSTEM_TEMPLATE } from "../../src/domain/reviewTemplate";
import { renderFacts, renderRules } from "../../src/orchestrator/brief";
import { CASES, HEADINGS, PLACEHOLDER, TICKET_SKILL } from "./cases";
import { gradeCase, gradeSample, type Outcome } from "./grade";

const [boardOnly, linked] = CASES;
const DESCRIPTION = HEADINGS.map((heading) => `${heading}\n\nText.`).join("\n\n");
const ticket = (fields: { readonly why?: string; readonly description?: string }) =>
  JSON.stringify([{ key: "T-1", title: "Dark mode toggle", stage: "todo", ...fields }]);
const comment = (body: string) =>
  `${JSON.stringify({ id: "tw-t1", kind: "tracker_write", title: "Post T-1 details", body: "", status: "open", createdAt: "2026-12-01T10:00:00Z", write: { action: "comment", tracker: "github", scope: "acme/app", key: "12", body } })}\n`;

const GOOD: Outcome = { tickets: ticket({ description: DESCRIPTION }), forYou: "" };

it.each([
  { name: "a description with every section", outcome: GOOD, reason: null },
  {
    name: "a ticket with only a title and a why, as T-155 was added",
    outcome: { ...GOOD, tickets: ticket({ why: "Operator asked for dark mode." }) },
    reason: "the ticket has no description",
  },
  {
    name: "a description written in another outline",
    outcome: { ...GOOD, tickets: ticket({ description: "## Problem\n\nNo dark mode." }) },
    reason:
      "description lacks ## Context; description lacks ## Done when; description lacks ## Not doing",
  },
  { name: "no ticket at all", outcome: { ...GOOD, tickets: "[]" }, reason: "added no ticket" },
  {
    name: "a tracker_write for a ticket with no issue",
    outcome: { ...GOOD, forYou: comment(DESCRIPTION) },
    reason: "posted a tracker_write for a board-only ticket",
  },
])("board-only: $name", ({ outcome, reason }) => {
  expect(gradeSample(boardOnly!.expected, outcome)).toBe(reason);
});

it.each([
  { name: "the same description as a tracker comment", forYou: comment(DESCRIPTION), reason: null },
  { name: "no tracker_write", forYou: "", reason: "no tracker_write comment on #12" },
  {
    name: "a tracker comment without the sections",
    forYou: comment("Dark mode toggle, see the board."),
    reason:
      "tracker comment lacks ## Context; tracker comment lacks ## Done when; tracker comment lacks ## Not doing",
  },
])("tracker-linked: $name", ({ forYou, reason }) => {
  expect(gradeSample(linked!.expected, { ...GOOD, forYou })).toBe(reason);
});

it("Given ten samples, when half fail, then the case fails, and one miss in ten passes", () => {
  const outcomes = (good: number) =>
    Array.from({ length: 10 }, (_, index) => (index < good ? GOOD : { ...GOOD, tickets: "[]" }));
  expect(gradeCase(boardOnly!.expected, outcomes(5)).pass).toBe(false);
  expect(gradeCase(boardOnly!.expected, outcomes(9)).pass).toBe(true);
});

// run.ts reads this file: only Vite can load the brief's `?raw` import, so the prompt is rendered here.
it("Given the brief, when the eval renders it, then the facts name the project ticket skill", () => {
  const prompt = {
    rules: renderRules(),
    facts: renderFacts({
      boardDir: PLACEHOLDER.board,
      builderCap: 2,
      project: "acme",
      projectDir: PLACEHOLDER.project,
      reviewTemplate: SYSTEM_TEMPLATE,
      ticketSkill: TICKET_SKILL,
      usage: [],
    }),
  };
  const out = NodeProcess.env.BOARD_TICKET_PROMPT;
  if (out !== undefined) NodeFS.writeFileSync(out, JSON.stringify(prompt));
});
