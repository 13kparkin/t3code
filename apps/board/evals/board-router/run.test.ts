import * as NodeFS from "node:fs";
import * as NodeProcess from "node:process";
import { expect, it } from "vite-plus/test";

import { callRoutingMessage } from "../../src/domain/projectCalls";
import { roleFiles } from "../../src/orchestrator/roles";
import { BOARDS, CALL_ID, CASES, PLACEHOLDER } from "./cases";
import { gradeCase, gradeSample } from "./grade";

const [split, control] = CASES;

const notes = (
  ticketNotes: ReadonlyArray<[string, string]>,
  boards: ReadonlyArray<string | null>,
) =>
  JSON.stringify({
    ticketNotes: ticketNotes.map(([board, ticket]) => ({ board, ticket, text: "x" })),
    newWork: boards.map((board) => ({ board, title: "x", why: "x" })),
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
  expect(gradeSample(split!.expected, text)).toBe(reason);
});

it("Given a web-only call, when the router puts a note on api's T-1, then the control fails", () => {
  const good = notes(
    [
      ["web", "T-1"],
      ["web", "T-3"],
    ],
    [],
  );
  expect(gradeSample(control!.expected, good)).toBe(null);
  expect(
    gradeSample(
      control!.expected,
      notes(
        [
          ["api", "T-1"],
          ["web", "T-3"],
        ],
        [],
      ),
    ),
  ).toBe("no note for web:T-1; a note for api:T-1");
});

it("Given ten samples, when half fail, then the case fails", () => {
  const runs = (good: number) =>
    Array.from({ length: 10 }, (_, index) => (index < good ? SPLIT_GOOD : ""));
  expect(gradeCase(split!.expected, runs(5)).pass).toBe(false);
  expect(gradeCase(split!.expected, runs(9)).pass).toBe(true);
});

// run.ts reads this file: only Vite can load the role's `?raw` import, so the prompt is rendered here.
// `rules` is the role text the run used, so a broken run's prompt.json shows what was removed.
it("Given the role, when the eval renders it, then it carries the routing paths", () => {
  const role = roleFiles.get("call-router.md");
  const message = callRoutingMessage({
    callId: CALL_ID,
    title: "Acme sync",
    workspaceRoot: PLACEHOLDER,
    boards: BOARDS,
  });
  expect(role).toContain("name: call-router");
  expect(message).toContain(`${PLACEHOLDER}/.agentboard/web/tickets.json`);
  const out = NodeProcess.env.BOARD_ROUTER_PROMPT;
  if (out !== undefined) {
    NodeFS.writeFileSync(
      out,
      JSON.stringify({ rules: role, facts: message.slice(message.indexOf("Transcript:")) }),
    );
  }
});
