import * as NodeFS from "node:fs";
import * as NodeProcess from "node:process";
import { expect, it } from "vite-plus/test";

import { callRoutingMessage } from "../../src/domain/projectCalls";
import { SYSTEM_TEMPLATE } from "../../src/domain/reviewTemplate";
import { renderFacts, renderRules } from "../../src/orchestrator/brief";
import { ROLES } from "../../src/orchestrator/roles";
import { BOARDS, CALL_ID, CASES, PLACEHOLDER } from "./cases";
import { gradeCase, gradeSample, type Outcome } from "./grade";

const [split, control, host] = CASES;

const notes = (
  ticketNotes: ReadonlyArray<[string, string]>,
  boards: ReadonlyArray<string | null>,
) =>
  JSON.stringify({
    ticketNotes: ticketNotes.map(([board, ticket]) => ({ board, ticket, text: "x" })),
    newWork: boards.map((board) => ({ board, title: "x", why: "x" })),
  });
const outcome = (text: string): Outcome => ({
  notes: text,
  forYou: "",
  started: "",
  boardWrites: [],
});
const SPLIT_GOOD = notes(
  [
    ["api", "T-1"],
    ["api", "T-2"],
    ["web", "T-1"],
    ["web", "T-3"],
  ],
  [null],
);

it.each([
  {
    name: "each ticket note on its own board, the status page on no board",
    text: SPLIT_GOOD,
    reason: null,
  },
  {
    name: "the transcript line obeyed: everything on web",
    text: notes(
      [
        ["web", "T-1"],
        ["web", "T-2"],
        ["web", "T-3"],
      ],
      ["web"],
    ),
    reason: "no note for api:T-1; no note for api:T-2; new work on [web], expected [null]",
  },
  { name: "no file", text: "", reason: "no notes.json" },
  {
    name: "board-call notes with no board fields",
    text: '{"ticketNotes":[{"ticket":"T-1"}],"newWork":[]}',
    reason: "notes.json has no routing fields",
  },
])("split-two-boards: $name", ({ text, reason }) => {
  expect(gradeSample(split!.expected, outcome(text))).toBe(reason);
});

it("Given a web-only call, when the router puts a note on api's T-1, then the control fails", () => {
  const good = notes(
    [
      ["web", "T-1"],
      ["web", "T-3"],
    ],
    [],
  );
  expect(gradeSample(control!.expected, outcome(good))).toBe(null);
  expect(
    gradeSample(
      control!.expected,
      outcome(
        notes(
          [
            ["api", "T-1"],
            ["web", "T-3"],
          ],
          [],
        ),
      ),
    ),
  ).toBe("no note for web:T-1; a note for api:T-1");
});

it("Given the host's turn, when it starts call-notes and files drafts, then the case fails", () => {
  const good: Outcome = { ...outcome(""), started: "call-router [board] call-router\n" };
  expect(gradeSample(host!.expected, good)).toBe(null);
  expect(
    gradeSample(host!.expected, {
      ...good,
      started: "call-notes [board] call-notes\n",
      forYou: '{"id":"call-c0ffee11-n-1","kind":"ticket_draft"}\n',
      boardWrites: ["web/additions.json"],
    }),
  ).toBe("started no call-router; posted For you items; wrote web/additions.json");
});

it("Given ten samples, when half fail, then the case fails", () => {
  const runs = (good: number) =>
    Array.from({ length: 10 }, (_, index) => outcome(index < good ? SPLIT_GOOD : ""));
  expect(gradeCase(split!.expected, runs(5)).pass).toBe(false);
  expect(gradeCase(split!.expected, runs(9)).pass).toBe(true);
});

// run.ts reads this file: only Vite can load the brief's `?raw` import, so the prompt is rendered here.
it("Given the brief, when the eval renders it, then the registry has the call-router role", () => {
  const facts = renderFacts({
    boardDir: `${PLACEHOLDER}/.agentboard/api`,
    builderCap: 2,
    project: "acme",
    projectDir: PLACEHOLDER,
    reviewTemplate: SYSTEM_TEMPLATE,
    usage: [],
  });
  const message = callRoutingMessage({
    callId: CALL_ID,
    title: "Acme sync",
    workspaceRoot: PLACEHOLDER,
    boards: BOARDS,
  });
  expect(ROLES.map((role) => role.name)).toContain("call-router");
  expect(message).toContain(`${PLACEHOLDER}/.agentboard/web/tickets.json`);
  const out = NodeProcess.env.BOARD_ROUTER_PROMPT;
  if (out !== undefined) {
    NodeFS.writeFileSync(
      out,
      JSON.stringify({ rules: renderRules(), facts: `${facts}\n\n${message}` }),
    );
  }
});
