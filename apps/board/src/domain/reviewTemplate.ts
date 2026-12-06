import * as Schema from "effect/Schema";

const Text = Schema.String.check(Schema.isNonEmpty());

const Lane = Schema.Struct({
  skill: Text,
  runsWhen: Text,
  mode: Schema.optionalKey(Text),
});

/** The measured checks a template can turn on, in the order the editor and the card list them. */
export const QUALITY_CHECKS = ["coverage", "crap", "mutation", "acceptance"] as const;
export type QualityCheck = (typeof QUALITY_CHECKS)[number];
export const QUALITY_CHECK_LABELS = {
  coverage: "Coverage and complexity on changed functions",
  crap: "CRAP on changed functions, over 10 fails",
  mutation: "Mutation testing on changed functions",
  acceptance: "Saved acceptance tests, re-run on every ticket",
} satisfies Record<QualityCheck, string>;

export const ReviewTemplate = Schema.Struct({
  name: Text,
  authorChecks: Schema.Array(Text),
  lanes: Schema.Array(Lane),
  /** The names in `authorChecks` and `lanes` that each board finds in its own project's folder. */
  projectSkills: Schema.optionalKey(Schema.Array(Text)),
  // Plain strings, because one name an older app does not know would fail the decode and reset all local state.
  checks: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type ReviewTemplate = typeof ReviewTemplate.Type;

export const BLIND_LANE = "blind-mutation";
export type QualityGate = QualityCheck | "blind";

/** The template's checks this app knows, in `QUALITY_CHECKS` order. */
export const templateChecks = (template: ReviewTemplate): ReadonlyArray<QualityCheck> =>
  QUALITY_CHECKS.filter((check) => template.checks?.includes(check) === true);

export const qualityGates = (template: ReviewTemplate): ReadonlyArray<QualityGate> => [
  ...templateChecks(template),
  ...(template.lanes.some((lane) => lane.skill === BLIND_LANE) ? (["blind"] as const) : []),
];

export const EVERY_TICKET = "on every ticket";

/** The `review-loop` skill as written. Every board starts on it, and nobody can edit or delete it. */
export const SYSTEM_TEMPLATE: ReviewTemplate = {
  name: "Review loop",
  authorChecks: ["simplify", "no-comments", "unslop", "pre-pr-reviewer"],
  lanes: [
    { skill: "ponytail-review", runsWhen: "always" },
    { skill: "test-evidence-review", runsWhen: "when the diff adds or changes tests" },
    {
      skill: "security-audit",
      mode: "guidance mode",
      runsWhen:
        "when the diff renders outside content, handles a key or token, or writes outside the app",
    },
    {
      skill: "receipts",
      runsWhen:
        "when the work claims test runs, screenshots, principles read, or other evidence; check each claim against its file",
    },
  ],
};

export const STRICT_TEMPLATE: ReviewTemplate = {
  ...SYSTEM_TEMPLATE,
  name: "Strict",
  lanes: [
    ...SYSTEM_TEMPLATE.lanes,
    { skill: BLIND_LANE, runsWhen: 'when the diff changes source code, as "Quality checks" says' },
  ],
  checks: [...QUALITY_CHECKS],
};

/** The templates the app ships, which nobody can edit or delete. */
export const SHIPPED_TEMPLATES: ReadonlyArray<ReviewTemplate> = [SYSTEM_TEMPLATE, STRICT_TEMPLATE];

export function pickTemplate(
  name: string | undefined,
  custom: ReadonlyArray<ReviewTemplate>,
): ReviewTemplate {
  return (
    [...custom, ...SHIPPED_TEMPLATES].find((template) => template.name === name) ?? SYSTEM_TEMPLATE
  );
}

/** The names a new template, or the edited one named `editing`, may not take. */
export const takenNames = (custom: ReadonlyArray<ReviewTemplate>, editing: string | null) =>
  [...SHIPPED_TEMPLATES, ...custom]
    .map((template) => template.name)
    .filter((name) => name !== editing);

/** The custom list with `next` in place of the template named `editing`, or last when it is new. */
export const withTemplate = (
  custom: ReadonlyArray<ReviewTemplate>,
  editing: string | null,
  next: ReviewTemplate,
) =>
  editing === null
    ? [...custom, next]
    : custom.map((template) => (template.name === editing ? next : template));

/** A skill the editor offers, with the projects whose folders hold it. No projects means a machine skill. */
export interface SkillRow {
  readonly name: string;
  readonly projects: ReadonlyArray<string>;
}

/** One row per name, sorted. A machine skill wins over a project skill of the same name, as in Claude Code. */
export function skillRows(
  machine: ReadonlyArray<string>,
  projects: ReadonlyArray<{ readonly title: string; readonly names: ReadonlyArray<string> }>,
): ReadonlyArray<SkillRow> {
  const global = new Set(machine);
  const holders = new Map<string, string[]>(machine.map((name) => [name, []]));
  for (const { title, names } of projects) {
    for (const name of new Set(names)) {
      if (global.has(name)) continue;
      holders.set(name, [...(holders.get(name) ?? []), title]);
    }
  }
  return [...holders]
    .map(([name, titles]) => ({ name, projects: titles }))
    .toSorted((left, right) => left.name.localeCompare(right.name));
}

/** The picked names that are project skills. A name no row lists keeps the mark `start` saved it with. */
export function projectSkillsOf(
  picked: ReadonlyArray<string>,
  rows: ReadonlyArray<SkillRow>,
  start: ReviewTemplate | null,
): ReadonlyArray<string> {
  const projects = new Map(rows.map((row) => [row.name, row.projects]));
  return picked.filter((name) => {
    const holders = projects.get(name);
    return holders === undefined
      ? start?.projectSkills?.includes(name) === true
      : holders.length > 0;
  });
}

const skills = (template: ReviewTemplate, names: ReadonlyArray<string>) =>
  names.length === 0 ? "none" : names.map((name) => skillName(template, name)).join(", ");

const skillName = (template: ReviewTemplate, name: string) =>
  template.projectSkills?.includes(name) ? `\`${name}\` (project skill)` : `\`${name}\``;

/** The template as the board facts and the change message state it. */
export function templateFacts(template: ReviewTemplate): string {
  return [
    `- The review template is \`${template.name}\`. Run it on every ticket, with the review-loop skill's rules.`,
    `  - Author checks, which the builder runs before it reports code-ready: ${skills(template, template.authorChecks)}.`,
    "  - Reviewer lanes, which you start after it, each as its own child:",
    ...(template.lanes.length === 0
      ? ["    - none."]
      : template.lanes.map(
          (lane) =>
            `    - ${skillName(template, lane.skill)}${lane.mode === undefined ? "" : ` in ${lane.mode}`}: ${lane.runsWhen}.`,
        )),
    ...(qualityGates(template).length === 0
      ? []
      : [
          `  - Quality checks, which \`bin/quality.mjs\` measures on changed code as "Quality checks" says: ${templateChecks(template).join(", ") || "none"}.`,
        ]),
    ...(qualityGates(template).includes("blind")
      ? [
          `  - The \`${BLIND_LANE}\` lane runs with the \`blind-mutator\` role as "Quality checks" says, never as a \`reviewer\` skill.`,
        ]
      : []),
  ].join("\n");
}
