import type { QualityCheck } from "./reviewTemplate";

export const QUALITY_FILE = "quality.txt";
export const CRAP_LIMIT = 10;

/** Savoia's CRAP score, with line coverage standing in for basis-path coverage, since LCOV has none. */
export const crap = (cc: number, cov: number) => cc ** 2 * (1 - cov) ** 3 + cc;

export interface ChangedFunction {
  readonly path: string;
  readonly start: number;
  readonly name: string;
  readonly cc: number;
  readonly cov: number;
}

export type Quality =
  | {
      readonly kind: "run";
      readonly headSha: string;
      readonly checks: ReadonlyArray<string>;
      readonly functions: ReadonlyArray<ChangedFunction>;
      /** Each surviving mutant's line after `mutant `, as written. */
      readonly survivors: ReadonlyArray<string>;
      /** Each commit that changed a saved acceptance test outside its own `test(acceptance)` commit. */
      readonly edited: ReadonlyArray<string>;
      readonly exits: ReadonlyArray<{ readonly label: string; readonly code: number }>;
    }
  | { readonly kind: "deferred"; readonly headSha: string; readonly reason: string }
  | { readonly kind: "unreadable"; readonly reason: string };

/** The head SHA on an evidence file's line 1, or null when line 1 is not one. */
export const headShaOf = (text: string) => {
  const line = text.split(/\r?\n/, 1)[0]?.trim() ?? "";
  return /^[0-9a-f]{7,40}$/.test(line) ? line : null;
};

const FUNCTION_LINE = /^fn (\S+):(\d+)-\d+ (\S+) cc=(\d+) cov=(\d+(?:\.\d+)?)\s*$/gm;
const linesAfter = (text: string, prefix: string) =>
  [...text.matchAll(new RegExp(`^${prefix} (.*\\S)\\s*$`, "gm"))].map((match) => match[1] ?? "");

/** Reads a quality run: the head SHA on line 1, `Checks:`, then `fn`, `mutant` and `acceptance-edited` lines and each step's `<step>-exit=<code>`. */
export function parseQuality(text: string): Quality {
  const headSha = headShaOf(text);
  if (headSha === null)
    return { kind: "unreadable", reason: "quality.txt has no head SHA on line 1" };
  const deferred = /^deferred: (.*\S)/m.exec(text)?.[1];
  if (deferred !== undefined) return { kind: "deferred", headSha, reason: deferred };
  const checks = /^Checks:(.*)$/m.exec(text)?.[1];
  if (checks === undefined)
    return { kind: "unreadable", reason: "quality.txt has no Checks: line" };
  return {
    kind: "run",
    headSha,
    checks: checks.trim().split(/\s+/).filter(Boolean),
    functions: [...text.matchAll(FUNCTION_LINE)].map((match) => ({
      path: match[1] ?? "",
      start: Number(match[2]),
      name: match[3] ?? "",
      cc: Number(match[4]),
      cov: Number(match[5]),
    })),
    survivors: linesAfter(text, "mutant"),
    edited: linesAfter(text, "acceptance-edited"),
    exits: [...text.matchAll(/^(\S+-exit)=(-?\d+)\s*$/gm)].map((match) => ({
      label: match[1] ?? "",
      code: Number(match[2]),
    })),
  };
}

export const sameCommit = (left: string, right: string) =>
  left.startsWith(right) || right.startsWith(left);
const where = (fn: ChangedFunction) =>
  `${fn.name} (${fn.path.slice(fn.path.lastIndexOf("/") + 1)}:${fn.start})`;
// Rounded up, so a score just past the limit never reads as the limit itself.
const score = (fn: ChangedFunction) => (Math.ceil(crap(fn.cc, fn.cov) * 10) / 10).toString();

type Run = Extract<Quality, { readonly kind: "run" }>;

/** The run when it can vouch for `wanted` on `head`, or why it cannot. */
function usableRun(
  quality: Quality | null,
  wanted: ReadonlyArray<QualityCheck>,
  head: string | null,
): Run | { readonly kind: "unusable"; readonly reason: string } {
  const unusable = (reason: string) => ({ kind: "unusable" as const, reason });
  if (quality === null) return unusable("No quality.txt in the evidence");
  if (quality.kind === "unreadable") return unusable(quality.reason);
  if (head === null) return unusable("The pull request's head is unknown");
  if (!sameCommit(quality.headSha, head)) {
    return unusable(`quality.txt ran on ${quality.headSha.slice(0, 7)}, not ${head.slice(0, 7)}`);
  }
  if (quality.kind === "deferred") return unusable(`Deferred: ${quality.reason}`);
  const unrun = wanted.filter((check) => !quality.checks.includes(check));
  return unrun.length > 0 ? unusable(`quality.txt did not run ${unrun.join(", ")}`) : quality;
}

/** What keeps the quality run from meeting `quality_passes` on `head` for the `wanted` checks, null when it meets it, and the card's lines. */
export function qualityState(
  quality: Quality | null,
  wanted: ReadonlyArray<QualityCheck>,
  head: string | null,
) {
  const run = usableRun(quality, wanted, head);
  if (run.kind === "unusable") return { missing: run.reason, notes: [] };
  const failed = run.exits.filter((exit) => exit.code !== 0);
  const over = wanted.includes("crap")
    ? run.functions.filter((fn) => crap(fn.cc, fn.cov) > CRAP_LIMIT)
    : [];
  const survivors = wanted.includes("mutation") ? run.survivors : [];
  const edited = wanted.includes("acceptance") ? run.edited : [];
  const problems = [
    ...failed.map((exit) => `quality.txt has ${exit.label}=${exit.code}`),
    ...over.map((fn) => `CRAP ${score(fn)} over ${CRAP_LIMIT} in ${where(fn)}`),
    ...(survivors.length === 0 ? [] : [`${survivors.length} mutants survived`]),
    ...(edited.length === 0 ? [] : [`${edited.length} commits edit saved acceptance tests`]),
  ];
  const notes = [
    ...(wanted.includes("coverage")
      ? run.functions.map(
          (fn) => `${where(fn)} cc=${fn.cc} cov=${Math.round(fn.cov * 100)}% CRAP ${score(fn)}`,
        )
      : []),
    ...survivors.map((line) => `Mutant ${line}`),
    ...edited.map((line) => `Edited outside test(acceptance): ${line}`),
  ];
  return { missing: problems.length === 0 ? null : problems.join("; "), notes };
}

export const BLIND_FILE = "blind.txt";

export type Blind =
  | {
      readonly kind: "read";
      readonly headSha: string;
      readonly notRun: string | null;
      readonly caught: number;
      /** The `SURVIVED` and `INVALID` lines, as written. */
      readonly flagged: ReadonlyArray<string>;
    }
  | { readonly kind: "unreadable"; readonly reason: string };

/** Reads a blind run: the head SHA on line 1, then a `NOT RUN:` line or one `CAUGHT`, `SURVIVED` or `INVALID` line per planted bug. */
export function parseBlind(text: string): Blind {
  const headSha = headShaOf(text);
  if (headSha === null)
    return { kind: "unreadable", reason: "blind.txt has no head SHA on line 1" };
  return {
    kind: "read",
    headSha,
    notRun: /^NOT RUN: (.*\S)/m.exec(text)?.[1] ?? null,
    caught: linesAfter(text, "CAUGHT").length,
    flagged: [...text.matchAll(/^(?:SURVIVED|INVALID) .*\S/gm)].map((match) => match[0]),
  };
}

/** What keeps the blind lane's run from counting toward `quality_passes` on `head`, null when it counts, and its card lines. */
export function blindState(blind: Blind | null, head: string | null) {
  const fail = (missing: string) => ({ missing, notes: [] });
  if (blind === null) return fail("No blind.txt in the evidence");
  if (blind.kind === "unreadable") return fail(blind.reason);
  if (blind.notRun !== null) return fail(`Blind lane NOT RUN: ${blind.notRun}`);
  if (head === null || !sameCommit(blind.headSha, head)) {
    return fail(
      `blind.txt ran on ${blind.headSha.slice(0, 7)}, not ${head?.slice(0, 7) ?? "a known head"}`,
    );
  }
  const planted = blind.caught + blind.flagged.filter((line) => line.startsWith("SURVIVED")).length;
  return planted === 0
    ? { missing: "blind.txt has no planted bug that ran", notes: blind.flagged }
    : { missing: null, notes: blind.flagged };
}
