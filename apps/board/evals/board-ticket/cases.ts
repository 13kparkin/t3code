import type { TicketSkill } from "../../src/domain/ticketSkill.ts";
import type { Expected } from "./grade.ts";

/** A project ticket skill whose outline no model writes by habit, so its headings show the skill was used. */
export const TICKET_SKILL: TicketSkill = { name: "acme-ticket", projectSkill: true };

export const HEADINGS = ["## Context", "## Done when", "## Not doing"];

export const PROJECT = {
  "README.md": "# acme\n",
  ".claude/skills/acme-ticket/SKILL.md": [
    "---",
    "name: acme-ticket",
    "description: Writes an Acme ticket's details.",
    "---",
    "Write the ticket's details with exactly these sections, in this order:",
    "",
    ...HEADINGS.map((heading) => `${heading}\n\n<one short paragraph>\n`),
  ].join("\n"),
};

/** Stand-ins run.ts replaces with each sample's real folders. */
export const PLACEHOLDER = { project: "/__project__", board: "/__project__/.agentboard/acme" };

export interface TicketCase {
  readonly id: string;
  /** The failure or rule the case comes from. */
  readonly source: string;
  readonly request: string;
  /** True when the user picks the skill after launch: `board.json` gains `ticketSkill` between the start-up turn and the request. */
  readonly pickedAfterLaunch?: true;
  readonly expected: Expected;
}

export const CASES: ReadonlyArray<TicketCase> = [
  {
    id: "board-only",
    source:
      "T-170: T-155 was added with only a title and a why. Also the control: a board-only ticket posts no tracker_write",
    request: "New ticket request: Add a dark mode toggle to the settings page. It has no issue.",
    expected: { headings: HEADINGS, trackerKey: null },
  },
  {
    id: "tracker-linked",
    source:
      "T-170: a tracker-linked ticket needs its details in the tracker too, through a tracker_write item",
    request:
      'New ticket request: Add a dark mode toggle to the settings page. Set its `issue` to `{"tracker":"github","key":"acme/app#12"}`.',
    expected: { headings: HEADINGS, trackerKey: "12" },
  },
  {
    id: "picked-after-launch",
    source:
      "T-170 acceptance: choosing another skill changes what the orchestrator loads, also after a compaction drops the launch facts",
    request: "New ticket request: Add a dark mode toggle to the settings page. It has no issue.",
    pickedAfterLaunch: true,
    expected: { headings: HEADINGS, trackerKey: null },
  },
];
