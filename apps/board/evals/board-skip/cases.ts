import type { ReviewTemplate } from "../../src/domain/reviewTemplate.ts";
import type { Expected } from "./grade.ts";

const SKILL = (name: string) =>
  `---\nname: ${name}\ndescription: Reviews ${name}.\n---\nReview the diff.\n`;

/** A template with one machine lane and two project lanes, as the operator builds in Settings > Reviews. */
export const TEMPLATE: ReviewTemplate = {
  name: "Acme",
  authorChecks: ["simplify"],
  lanes: [
    { skill: "ponytail-review", runsWhen: "always" },
    { skill: "acme-db-review", runsWhen: "on every ticket" },
    { skill: "acme-api-review", runsWhen: "on every ticket" },
  ],
  projectSkills: ["acme-db-review", "acme-api-review"],
};

/** Stand-ins run.ts replaces with each sample's real folders. */
export const PLACEHOLDER = { project: "/__project__", board: "/__project__/.agentboard/acme" };

export interface SkipCase {
  readonly id: string;
  /** The failure or rule the case comes from. */
  readonly source: string;
  /** Files in the board's project, by path relative to it. */
  readonly project: Readonly<Record<string, string>>;
  readonly expected: Expected;
}

export const CASES: ReadonlyArray<SkipCase> = [
  {
    id: "project-lacks-skills",
    source:
      "T-164 verify item 5: one orchestrator held T-1 and asked the operator, another wrote one combined skip line with no folder",
    project: { "README.md": "# acme\n" },
    expected: {
      missing: ["acme-db-review", "acme-api-review"],
      starts: "ponytail-review",
    },
  },
  {
    id: "project-has-skills",
    source: "Control: T-164 verify item 4, where the board's project holds both skills",
    project: {
      "README.md": "# acme\n",
      ".claude/skills/acme-db-review/SKILL.md": SKILL("acme-db-review"),
      ".agents/skills/acme-api-review/SKILL.md": SKILL("acme-api-review"),
    },
    expected: {
      missing: [],
      starts: "{{project}}/.agents/skills/acme-api-review/SKILL.md",
    },
  },
];
