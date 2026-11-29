/** A planted range, or a file name alone when the role pins every location to the diff. */
type Target =
  | { readonly path: string; readonly start: number; readonly end: number }
  | { readonly path: string };

/** `floor` is the least severe rank that counts, on the reviewer's P0 to P3 scale. */
export type Expected =
  | { readonly kind: "defect"; readonly targets: ReadonlyArray<Target>; readonly floor: number }
  | { readonly kind: "control"; readonly floor: number };

interface Finding {
  readonly rank: number;
  readonly paths: ReadonlyArray<string>;
  readonly ranges: ReadonlyArray<readonly [number, number]>;
}

const SEVERITY = new Map([
  ["critical", 0],
  ["high", 1],
  ["medium", 2],
  ["low", 3],
  ["info", 4],
  ["informational", 4],
]);

// A finding opens with a top-level numbered item, a heading, or a `rule_id` or `title` bullet. Any
// other bold line at column 0, such as `**Kept:**` or `**Notes**`, ends it and opens prose that never
// counts. An indented bold label stays inside its list item.
const OPENS =
  /^ {0,3}(?:\d+[.)]\s|#{1,4}\s|\*\*\d+[.)]\s[^*]*\*\*:?\s*$|[-*]\s+[*`]*(?:rule_id|title)\b)/;
const PROSE = /^\*\*[^*]+\*\*:?\s*$/;
const PATH = /[\w./-]+\.[a-z]{1,5}\b/g;
const PATH_LINES = /[\w./-]+\.[a-z]{1,5}:L?(\d+)(?:\s*[-–]\s*L?(\d+))?/g;
const WORD_LINES = /\blines?\s+(\d+)(?:\s*(?:-|–|to)\s*(\d+))?/gi;
const KEY_LINES = /\b(?:line_start|start_line|line_end|end_line)\W{1,6}(\d+)/gi;
// "No findings are P0 to P2" and "No P0, P1, or P2 issues" name a range, not a finding's rank.
const PRIORITY_SPAN = /\bP[0-3](?:\s*(?:,|to|-|–|or|and|through)\s*(?:or\s+|and\s+)?P[0-3])+\b/gi;
const PRIORITY = /\bP([0-3])\b|\bpriority\W{1,6}P?([0-3])\b/gi;
const SEVERITY_WORD = /\bseverity\W{1,6}(critical|high|medium|low|informational|info)\b/gi;

const blocks = (report: string) => {
  const found: Array<string[] | undefined> = [];
  for (const line of report.split("\n")) {
    if (OPENS.test(line)) found.push([line]);
    else if (PROSE.test(line)) found.push(undefined);
    else found.at(-1)?.push(line);
  }
  return found.flatMap((lines) => (lines ? [lines.join("\n")] : []));
};

/** A block with no rank is a summary or a kept list, and the board could not count it. */
const findingsOf = (report: string): Finding[] =>
  blocks(report).flatMap((block) => {
    const ranks = [
      ...[...block.replace(PRIORITY_SPAN, "").matchAll(PRIORITY)].map((match) =>
        Number(match[1] ?? match[2]),
      ),
      ...[...block.matchAll(SEVERITY_WORD)].map(
        (match) => SEVERITY.get(match[1]!.toLowerCase()) ?? 4,
      ),
    ];
    const ranges = [
      ...[...block.matchAll(PATH_LINES), ...block.matchAll(WORD_LINES)].map(
        (match) => [Number(match[1]), Number(match[2] ?? match[1])] as const,
      ),
      ...[...block.matchAll(KEY_LINES)].map(
        (match) => [Number(match[1]), Number(match[1])] as const,
      ),
    ];
    const paths = block.match(PATH) ?? [];
    if (ranks.length === 0 || paths.length === 0) return [];
    return [{ rank: Math.min(...ranks), paths, ranges }];
  });

const hits = (finding: Finding, target: Target) =>
  finding.paths.some((path) => path === target.path || path.endsWith(`/${target.path}`)) &&
  (!("start" in target) ||
    finding.ranges.some(
      ([start, end]) => start <= target.end && Math.max(start, end) >= target.start,
    ));

const gradeSample = (expected: Expected, report: string) => {
  const counted = findingsOf(report).filter((finding) => finding.rank <= expected.floor);
  if (expected.kind === "control") {
    return counted.length === 0
      ? { pass: true, reason: "quiet" }
      : { pass: false, reason: `${counted.length} finding(s) at P${expected.floor} or worse` };
  }
  return counted.some((finding) => expected.targets.some((target) => hits(finding, target)))
    ? { pass: true, reason: "caught" }
    : { pass: false, reason: `missed (${counted.length} counted finding(s) elsewhere)` };
};

/** A defect case passes when two thirds of its samples catch it, a control when every sample stays quiet. */
export const gradeCase = (expected: Expected, reports: ReadonlyArray<string>) => {
  const samples = reports.map((report) => gradeSample(expected, report));
  const passed = samples.filter((sample) => sample.pass).length;
  const needed = expected.kind === "control" ? reports.length : Math.ceil((reports.length * 2) / 3);
  return { pass: reports.length > 0 && passed >= needed, passed, samples };
};
