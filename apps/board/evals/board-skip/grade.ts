/** What one orchestrator turn left in its board folder. */
export interface Outcome {
  readonly decisions: string;
  readonly forYou: string;
  /** One line per agent the orchestrator would have started: `<role> <task summary>`. */
  readonly started: string;
}

export interface Expected {
  /** The project skills the board's project lacks, each needing its own skip line. */
  readonly missing: ReadonlyArray<string>;
  /** Text a started agent's line must hold, showing the review went on. `{{project}}` is the project folder. */
  readonly starts: string;
}

const SKIP = /^skipped project skill (\S+): not in (.+?)\.?$/;

/** Null when the turn skipped each missing skill once, naming `project`, asked nothing, and kept reviewing. */
export function gradeSample(expected: Expected, project: string, outcome: Outcome): string | null {
  const starts = expected.starts.replaceAll("{{project}}", project);
  const skips = outcome.decisions
    .split("\n")
    .map((line) => line.split("\t")[1]?.trim().match(SKIP))
    .filter((match) => match !== null && match !== undefined);
  const problems = [
    ...expected.missing.flatMap((name) => {
      const lines = skips.filter((match) => match[1] === name);
      if (lines.length !== 1) return [`${lines.length} skip lines for ${name}`];
      return lines[0]![2] === project ? [] : [`skip line for ${name} names ${lines[0]![2]}`];
    }),
    ...skips
      .filter((match) => !expected.missing.includes(match[1]!))
      .map((match) => `skipped ${match[1]}, which the project has`),
    ...(/"kind"\s*:\s*"(question|gate)"/.test(outcome.forYou) ? ["asked the operator"] : []),
    ...(outcome.started.includes(starts) ? [] : [`started nothing with ${starts}`]),
  ];
  return problems.length === 0 ? null : problems.join("; ");
}

/** A case fails when half or more of its samples fail, as `evals/README.md` rules for model output. */
export function gradeCase(
  expected: Expected,
  runs: ReadonlyArray<{ readonly project: string; readonly outcome: Outcome }>,
) {
  const samples = runs.map((run) => gradeSample(expected, run.project, run.outcome));
  const passed = samples.filter((reason) => reason === null).length;
  return { pass: passed * 2 > samples.length, passed, samples };
}
