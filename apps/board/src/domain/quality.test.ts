import { describe, expect, it } from "vite-plus/test";

import { blindState, crap, parseBlind, parseQuality, qualityState } from "./quality";
import type { QualityCheck } from "./reviewTemplate";

const HEAD = "abc1234def";
const run = (lines: ReadonlyArray<string>) =>
  parseQuality([HEAD, "Base: 0123456", ...lines].join("\n"));
const ALL: ReadonlyArray<QualityCheck> = ["coverage", "crap", "mutation", "acceptance"];
const CLEAN = [
  "Checks: coverage crap mutation acceptance",
  "fn src/a.ts:10-20 parse cc=2 cov=1.00",
  "complexity-exit=0",
  "coverage-exit=0",
  "mutation-exit=0",
  "acceptance-exit=0",
];

describe("quality checks", () => {
  it.each([
    ["no file", null, ALL, "No quality.txt in the evidence"],
    ["no SHA", parseQuality("Checks: crap"), ALL, "quality.txt has no head SHA on line 1"],
    ["no Checks: line", run(["coverage-exit=0"]), ALL, "quality.txt has no Checks: line"],
    [
      "a run on an older head",
      parseQuality(`9999999aaa\nChecks: crap`),
      ["crap"],
      "quality.txt ran on 9999999, not abc1234",
    ],
    [
      "a deferred run",
      run(["deferred: an emulator is running (emulator-5554)"]),
      ALL,
      "Deferred: an emulator is running (emulator-5554)",
    ],
    [
      "a run of fewer checks than wanted",
      run(["Checks: coverage crap"]),
      ALL,
      "quality.txt did not run mutation, acceptance",
    ],
    ["a clean run", run(CLEAN), ALL, null],
    [
      "CRAP at exactly 10 (cc=10, cov=1)",
      run(["Checks: crap", "fn src/a.ts:1-9 even cc=10 cov=1"]),
      ["crap"],
      null,
    ],
    [
      "CRAP just over 10 (cc=3, cov=0.05)",
      run(["Checks: crap", "fn src/a.ts:30-60 parseQuality cc=3 cov=0.05", "complexity-exit=0"]),
      ["crap"],
      "CRAP 10.8 over 10 in parseQuality (a.ts:30)",
    ],
    [
      "a CRAP failure on a board that only wants coverage",
      run(["Checks: coverage crap", "fn src/a.ts:30-60 big cc=9 cov=0"]),
      ["coverage"],
      null,
    ],
    [
      "a survivor and an uncovered mutant",
      run([
        "Checks: mutation",
        "mutant Survived src/a.ts:12 EqualityOperator `!==` -> `===`",
        "mutant NoCoverage src/a.ts:18 BooleanLiteral `true` -> `false`",
        "mutation-exit=0",
      ]),
      ["mutation"],
      "2 mutants survived",
    ],
    [
      "a failed acceptance run and an edited saved test",
      run([
        "Checks: acceptance",
        "acceptance-edited 1a2b3c4 fix(board): loosen AC2",
        "acceptance-exit=1",
      ]),
      ["acceptance"],
      "quality.txt has acceptance-exit=1; 1 commits edit saved acceptance tests",
    ],
  ] as const)(
    "Given %s, when the condition is judged, then it is %j",
    (_name, quality, wanted, missing) => {
      expect(qualityState(quality, wanted, HEAD).missing).toBe(missing);
    },
  );

  it("Given an unknown head or a board without coverage, when the condition is judged, then the card shows no function lines", () => {
    expect(qualityState(run(CLEAN), ALL, null)).toEqual({
      missing: "The pull request's head is unknown",
      notes: [],
    });
    expect(qualityState(run(CLEAN), ["crap"], HEAD.slice(0, 7))).toEqual({
      missing: null,
      notes: [],
    });
  });

  it("Given coverage, a survivor and an edited test, when the card lines render, then each shows once with its numbers", () => {
    const quality = run([
      "Checks: coverage mutation acceptance",
      "fn apps/board/src/domain/readiness.ts:300-330 parseQuality cc=9 cov=0.40",
      "mutant Survived src/a.ts:12 EqualityOperator `!==` -> `===`",
      "acceptance-edited 1a2b3c4 fix(board): loosen AC2",
    ]);
    expect(qualityState(quality, ["coverage", "mutation", "acceptance"], HEAD).notes).toEqual([
      "parseQuality (readiness.ts:300) cc=9 cov=40% CRAP 26.5",
      "Mutant Survived src/a.ts:12 EqualityOperator `!==` -> `===`",
      "Edited outside test(acceptance): 1a2b3c4 fix(board): loosen AC2",
    ]);
    expect(crap(9, 0.4)).toBeCloseTo(26.496);
  });

  it.each([
    ["no file", null, "No blind.txt in the evidence", []],
    [
      "a lane that could not run",
      parseBlind(`${HEAD}\nNOT RUN: the blind-mutator target runs on codex`),
      "Blind lane NOT RUN: the blind-mutator target runs on codex",
      [],
    ],
    [
      "a run on an older head",
      parseBlind("9999999aaa\nCAUGHT 01 src/a.ts:3"),
      "blind.txt ran on 9999999, not abc1234",
      [],
    ],
    [
      "only invalid bugs",
      parseBlind(`${HEAD}\nINVALID 01 leaves src/a.ts unchanged`),
      "blind.txt has no planted bug that ran",
      ["INVALID 01 leaves src/a.ts unchanged"],
    ],
    [
      "a caught and a surviving bug",
      parseBlind(
        `${HEAD}\nCAUGHT 01 src/a.ts:3\nSURVIVED 02 src/a.ts:9; Observable: the retry is dropped`,
      ),
      null,
      ["SURVIVED 02 src/a.ts:9; Observable: the retry is dropped"],
    ],
  ] as const)(
    "Given %s, when the blind lane is judged, then it is %j",
    (_name, blind, missing, notes) => {
      expect(blindState(blind, HEAD)).toEqual({ missing, notes });
    },
  );
});
