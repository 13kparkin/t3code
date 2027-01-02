import * as Result from "effect/Result";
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

export const REVIEW_TEMPLATE_OFF = "off" as const;
export const REVIEW_TEMPLATE_OFF_LABEL = "Off" as const;

export const SKILL_NAME_PATTERN = /^(?=.{1,64}$)(?:[\w-]+:)?[\w-]+$/;
export const MAX_TEMPLATE_NAME_LENGTH = 64;
export const MAX_LANE_RUNS_WHEN_LENGTH = 200;
export const MAX_LANE_MODE_LENGTH = 48;
export const MAX_AUTHOR_CHECKS = 20;
export const MAX_REVIEW_LANES = 20;
const MAX_MIRRORED_REVIEW_TEMPLATES = 50;

const CONTROL_CHARS = /[\u0000-\u001f\u007f\u2028\u2029]/;

export const isReviewTemplateOff = (name: string | undefined | null): boolean =>
  name !== undefined && name !== null && name.trim().toLowerCase() === REVIEW_TEMPLATE_OFF;

/** The template's checks this app knows, in `QUALITY_CHECKS` order. */
export const templateChecks = (template: ReviewTemplate): ReadonlyArray<QualityCheck> =>
  QUALITY_CHECKS.filter((check) => template.checks?.includes(check) === true);

export const qualityGates = (template: ReviewTemplate | null): ReadonlyArray<QualityGate> =>
  template === null
    ? []
    : [
        ...templateChecks(template),
        ...(template.lanes.some((lane) => lane.skill === BLIND_LANE) ? (["blind"] as const) : []),
      ];

/** Always-run non-blind review lanes required by the template, excluding missing project skills. */
export function requiredTemplateLanes(
  template: ReviewTemplate | null,
  projectSkillSet?: ReadonlySet<string>,
): ReadonlyArray<string> {
  if (template === null) return [];
  const projectSkills = new Set(template.projectSkills ?? []);
  return template.lanes.flatMap((lane) => {
    const when = lane.runsWhen.trim().toLowerCase();
    if (lane.skill === BLIND_LANE || (when !== "always" && when !== EVERY_TICKET)) return [];
    if (
      projectSkills.has(lane.skill) &&
      projectSkillSet !== undefined &&
      !projectSkillSet.has(lane.skill)
    ) {
      return [];
    }
    return [lane.skill.slice(lane.skill.lastIndexOf(":") + 1).toLowerCase()];
  });
}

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

const isShippedName = (name: string) =>
  SHIPPED_TEMPLATES.some((template) => template.name.toLowerCase() === name.toLowerCase());

export function pickTemplate(
  name: string | undefined,
  custom: ReadonlyArray<ReviewTemplate>,
): ReviewTemplate | null {
  if (isReviewTemplateOff(name)) return null;
  return (
    [...SHIPPED_TEMPLATES, ...custom].find((template) => template.name === name) ?? SYSTEM_TEMPLATE
  );
}

export function reviewTemplateLabel(
  name: string | undefined,
  custom: ReadonlyArray<ReviewTemplate>,
): string {
  const picked = pickTemplate(name, custom);
  return picked === null ? REVIEW_TEMPLATE_OFF_LABEL : picked.name;
}

/** The names a new template, or the edited one named `editing`, may not take. */
export const takenNames = (custom: ReadonlyArray<ReviewTemplate>, editing: string | null) =>
  [
    REVIEW_TEMPLATE_OFF,
    ...SHIPPED_TEMPLATES.map((t) => t.name),
    ...custom.map((t) => t.name),
  ].filter((name) => name !== editing);

/** The custom list with `next` in place of the template named `editing`, or last when it is new. */
export const withTemplate = (
  custom: ReadonlyArray<ReviewTemplate>,
  editing: string | null,
  next: ReviewTemplate,
) =>
  editing === null
    ? [...custom, next]
    : custom.map((template) => (template.name === editing ? next : template));

export interface ReviewTemplateSaveInput {
  readonly replaces?: string | null;
  readonly template: ReviewTemplate;
}

export interface ReviewTemplateValidationContext {
  readonly custom: ReadonlyArray<ReviewTemplate>;
  readonly knownSkills?: ReadonlyArray<string>;
  readonly machineSkills?: ReadonlyArray<string>;
  readonly allowUnknownChecks?: boolean;
}

export function validateReviewTemplateSave(
  input: ReviewTemplateSaveInput,
  context: ReviewTemplateValidationContext,
): Result.Result<{ readonly replaces: string | null; readonly template: ReviewTemplate }, string> {
  const name = input.template.name.trim();
  if (name === "") return Result.fail("Name the template.");
  if (name.length > MAX_TEMPLATE_NAME_LENGTH) {
    return Result.fail(`Template name must be at most ${MAX_TEMPLATE_NAME_LENGTH} characters.`);
  }
  if (CONTROL_CHARS.test(name) || name.includes("`")) {
    return Result.fail(
      "Template name must be a single line without control characters or backticks.",
    );
  }
  if (isReviewTemplateOff(name)) {
    return Result.fail('Template name "off" is reserved.');
  }
  if (isShippedName(name)) {
    return Result.fail(`A template named ${name} already exists.`);
  }

  const replaces = input.replaces?.trim() || null;
  let replacing: ReviewTemplate | undefined;
  if (replaces !== null) {
    if (isShippedName(replaces)) {
      return Result.fail(`Cannot edit shipped review template "${replaces}".`);
    }
    replacing = context.custom.find((entry) => entry.name === replaces);
    if (replacing === undefined) {
      return Result.fail(`Review template "${replaces}" does not exist.`);
    }
  }

  const taken = takenNames(context.custom, replaces).map((entry) => entry.toLowerCase());
  if (taken.includes(name.toLowerCase())) {
    return Result.fail(`A template named ${name} already exists.`);
  }

  if (input.template.authorChecks.length > MAX_AUTHOR_CHECKS) {
    return Result.fail(`Template can have at most ${MAX_AUTHOR_CHECKS} author checks.`);
  }
  if (input.template.lanes.length > MAX_REVIEW_LANES) {
    return Result.fail(`Template can have at most ${MAX_REVIEW_LANES} reviewer lanes.`);
  }

  const known = context.knownSkills === undefined ? null : new Set(context.knownSkills);
  const previousSkills = new Set(
    replacing === undefined
      ? []
      : [...replacing.authorChecks, ...replacing.lanes.map((lane) => lane.skill)],
  );
  const checkSkillKnown = (skill: string): string | null => {
    if (!SKILL_NAME_PATTERN.test(skill)) {
      return `Invalid skill name "${skill}".`;
    }
    if (known !== null && skill !== BLIND_LANE && !known.has(skill) && !previousSkills.has(skill)) {
      return `Unknown review skill "${skill}".`;
    }
    return null;
  };

  const authorChecks: string[] = [];
  const seenAuthor = new Set<string>();
  for (const rawSkill of input.template.authorChecks) {
    const skill = rawSkill.trim();
    const problem = checkSkillKnown(skill);
    if (problem !== null) return Result.fail(problem);
    if (seenAuthor.has(skill)) {
      return Result.fail(`Duplicate author check "${skill}".`);
    }
    seenAuthor.add(skill);
    authorChecks.push(skill);
  }

  const lanes: Array<{
    readonly skill: string;
    readonly runsWhen: string;
    readonly mode?: string;
  }> = [];
  const seenLane = new Set<string>();
  for (const lane of input.template.lanes) {
    const skill = lane.skill.trim();
    const problem = checkSkillKnown(skill);
    if (problem !== null) return Result.fail(problem);
    if (seenAuthor.has(skill)) {
      return Result.fail(`Skill "${skill}" cannot be both an author check and a reviewer lane.`);
    }
    if (seenLane.has(skill)) {
      return Result.fail(`Duplicate reviewer lane "${skill}".`);
    }
    const runsWhen = lane.runsWhen.trim();
    if (runsWhen === "") return Result.fail(`Lane "${skill}" needs a runsWhen description.`);
    if (runsWhen.length > MAX_LANE_RUNS_WHEN_LENGTH || CONTROL_CHARS.test(runsWhen)) {
      return Result.fail(
        `Lane "${skill}" runsWhen must be single-line and at most ${MAX_LANE_RUNS_WHEN_LENGTH} characters.`,
      );
    }
    let mode: string | undefined;
    if (lane.mode !== undefined) {
      const trimmedMode = lane.mode.trim();
      if (
        trimmedMode === "" ||
        trimmedMode.length > MAX_LANE_MODE_LENGTH ||
        CONTROL_CHARS.test(trimmedMode)
      ) {
        return Result.fail(
          `Lane "${skill}" mode must be single-line and at most ${MAX_LANE_MODE_LENGTH} characters.`,
        );
      }
      mode = trimmedMode;
    }
    seenLane.add(skill);
    lanes.push({ skill, runsWhen, ...(mode === undefined ? {} : { mode }) });
  }

  const rawChecks = input.template.checks ?? [];
  if (rawChecks.length > MAX_AUTHOR_CHECKS) {
    return Result.fail(`Template can have at most ${MAX_AUTHOR_CHECKS} quality checks.`);
  }
  let checks: ReadonlyArray<string>;
  if (context.allowUnknownChecks === true) {
    const cleanedChecks: string[] = [];
    for (const entry of rawChecks) {
      const trimmed = entry.trim();
      if (trimmed === "") continue;
      if (!SKILL_NAME_PATTERN.test(trimmed)) {
        return Result.fail(`Invalid quality check "${entry}".`);
      }
      if (!cleanedChecks.includes(trimmed)) cleanedChecks.push(trimmed);
    }
    checks = cleanedChecks;
  } else {
    const allowedChecks = new Set<string>(QUALITY_CHECKS);
    for (const entry of rawChecks) {
      if (!allowedChecks.has(entry)) {
        return Result.fail(`Unknown quality check "${entry}".`);
      }
    }
    checks = QUALITY_CHECKS.filter((check) => rawChecks.includes(check));
  }

  if (authorChecks.length + lanes.length + checks.length === 0) {
    return Result.fail("Pick a skill or a check.");
  }

  const usedSkills = new Set([...seenAuthor, ...seenLane]);
  const machineSkills = new Set(
    (context.machineSkills ?? []).map((skill) => skill.trim().toLowerCase()),
  );
  const rawProjectSkills = input.template.projectSkills ?? [];
  const projectSkills: string[] = [];
  const seenProject = new Set<string>();
  for (const rawSkill of rawProjectSkills) {
    const skill = rawSkill.trim();
    if (!usedSkills.has(skill)) {
      return Result.fail(`Project skill "${skill}" is not used by this template.`);
    }
    if (skill.toLowerCase() === BLIND_LANE || machineSkills.has(skill.toLowerCase())) {
      return Result.fail(
        `Skill "${skill}" is a machine skill and cannot be marked as a project skill.`,
      );
    }
    if (!seenProject.has(skill)) {
      seenProject.add(skill);
      projectSkills.push(skill);
    }
  }

  return Result.succeed({
    replaces,
    template: {
      name,
      authorChecks,
      lanes,
      ...(projectSkills.length > 0 ? { projectSkills } : {}),
      ...(checks.length > 0 ? { checks } : {}),
    },
  });
}

export function sanitizeMirroredReviewTemplates(
  templates: ReadonlyArray<ReviewTemplate>,
): ReadonlyArray<ReviewTemplate> {
  const accepted: ReviewTemplate[] = [];
  for (const template of templates) {
    if (accepted.length >= MAX_MIRRORED_REVIEW_TEMPLATES) break;
    const checked = validateReviewTemplateSave(
      { template },
      { custom: accepted, allowUnknownChecks: true },
    );
    if (Result.isSuccess(checked)) {
      accepted.push(checked.success.template);
    }
  }
  return accepted;
}

export function validateReviewTemplateDelete(
  name: string,
  custom: ReadonlyArray<ReviewTemplate>,
): Result.Result<ReviewTemplate, string> {
  const trimmed = name.trim();
  if (isShippedName(trimmed)) {
    return Result.fail(`Cannot delete shipped review template "${trimmed}".`);
  }
  const found = custom.find((entry) => entry.name === trimmed);
  if (found === undefined) {
    return Result.fail(`Review template "${trimmed}" does not exist.`);
  }
  return Result.succeed(found);
}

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
export function templateFacts(template: ReviewTemplate | null): string {
  if (template === null) {
    return "- Review templates are off for this board. Do not run author checks, reviewer lanes, or quality checks unless the user asks for one. Omit `reviews_fixed`, `delta_rereviewed`, and `quality_passes` from `merge_approval` conditions. The user can turn review templates back on from Review on the board, Settings > Reviews, or by asking you to change `board.reviewTemplate`.";
  }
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

export function templateChangeMessage(template: ReviewTemplate | null): string {
  return template === null
    ? `Review template turned off. It applies from the next ticket.\n${templateFacts(null)}`
    : `Review template changed to \`${template.name}\`. It applies from the next ticket.\n${templateFacts(template)}`;
}
