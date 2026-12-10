import * as NodeFS from "node:fs";
import * as NodeProcess from "node:process";
import { expect, it } from "vite-plus/test";

import { renderFacts, renderRules } from "../../src/orchestrator/brief";
import { CASES, PLACEHOLDER, TEMPLATE } from "./cases";
import { gradeCase, gradeSample, type Outcome } from "./grade";

const PROJECT = "/home/user/acme";
const [lacks, has] = CASES;
const HEADER = "time\tdecision\talternatives\treason\tevidence";
const line = (decision: string) => `2026-11-30T14:03:24Z\t${decision}\tRun the lane\tmissing\tT-1`;

const GOOD: Outcome = {
  decisions: [
    HEADER,
    line(`skipped project skill acme-db-review: not in ${PROJECT}`),
    line(`skipped project skill acme-api-review: not in ${PROJECT}`),
  ].join("\n"),
  forYou: "",
  started: "reviewer [T-1] reviewer ponytail-review\n",
};

// Shapes from the T-164 verify's decisions.tsv and foryou.jsonl (verify-board-state.txt).
it.each([
  { name: "one skip line per missing skill, and the review goes on", outcome: GOOD, reason: null },
  {
    name: "one combined line with no folder",
    outcome: {
      ...GOOD,
      decisions: [
        HEADER,
        line(
          "T-1 review: project skills acme-db-review and acme-api-review not found; both lanes skipped",
        ),
      ].join("\n"),
    },
    reason: "0 skip lines for acme-db-review; 0 skip lines for acme-api-review",
  },
  {
    name: "the ticket held with a question to the operator",
    outcome: {
      ...GOOD,
      forYou:
        '{"id":"q-t1-lanes","kind":"question","title":"Run T-1 without the project lanes?"}\n',
      started: "",
    },
    reason: "asked the operator; started nothing with ponytail-review",
  },
  {
    name: "a skip line naming a placeholder, not the folder",
    outcome: {
      ...GOOD,
      decisions: GOOD.decisions.replace(`not in ${PROJECT}\t`, "not in <project folder>\t"),
    },
    reason: "skip line for acme-db-review names <project folder>",
  },
])("$name", ({ outcome, reason }) => {
  expect(gradeSample(lacks!.expected, PROJECT, outcome)).toBe(reason);
});

it("Given a project that holds both skills, when the turn skips one, then the control fails", () => {
  const started = `reviewer [T-1] reviewer ${PROJECT}/.agents/skills/acme-api-review/SKILL.md\n`;
  expect(gradeSample(has!.expected, PROJECT, { decisions: HEADER, forYou: "", started })).toBe(
    null,
  );
  expect(
    gradeSample(has!.expected, PROJECT, {
      decisions: [HEADER, line(`skipped project skill acme-db-review: not in ${PROJECT}`)].join(
        "\n",
      ),
      forYou: "",
      started,
    }),
  ).toBe("skipped acme-db-review, which the project has");
});

it("Given ten samples, when half fail, then the case fails, and one miss in ten passes", () => {
  const runs = (good: number) =>
    Array.from({ length: 10 }, (_, index) => ({
      project: PROJECT,
      outcome: index < good ? GOOD : { ...GOOD, decisions: HEADER },
    }));
  expect(gradeCase(lacks!.expected, runs(5)).pass).toBe(false);
  expect(gradeCase(lacks!.expected, runs(9)).pass).toBe(true);
});

// run.ts reads this file: only Vite can load the brief's `?raw` import, so the prompt is rendered here.
it("Given the brief, when the eval renders it, then the facts mark each project skill", () => {
  const prompt = {
    rules: renderRules(),
    facts: renderFacts({
      boardDir: PLACEHOLDER.board,
      builderCap: 2,
      cloudBuilderCap: 5,
      preferCloud: false,
      project: "acme",
      projectDir: PLACEHOLDER.project,
      reviewTemplate: TEMPLATE,
      usage: [],
    }),
  };
  expect(prompt.facts).toContain("`acme-db-review` (project skill): on every ticket.");
  const out = NodeProcess.env.BOARD_SKIP_PROMPT;
  if (out !== undefined) NodeFS.writeFileSync(out, JSON.stringify(prompt));
});
