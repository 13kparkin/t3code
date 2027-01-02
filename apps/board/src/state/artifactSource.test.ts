import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { evaluateReadiness, missingKeys, parseReviewEvidence } from "../domain/readiness";
import { type BoardListing, watchArtifacts } from "./artifactSource";
import { locateReviewEvidenceEntries, reviewEvidenceKey } from "./artifacts";

it("shows the open ticket's files before the walk of a big store ends when the host cannot list", async () => {
  const board = ".agentboard/main";
  const tickets = Array.from({ length: 200 }, (_, at) => `T-${at}`);
  const file = `${board}/artifacts/T-199/run/proof.txt`;
  const directory = (path: string) => ({ path, kind: "directory" });
  const folders = new Map([
    [board, [directory(`${board}/artifacts`)]],
    [`${board}/artifacts`, tickets.map((key) => directory(`${board}/artifacts/${key}`))],
    [`${board}/artifacts/T-199`, [directory(`${board}/artifacts/T-199/run`)]],
    [`${board}/artifacts/T-199/run`, [{ path: file, kind: "file" }]],
  ]);
  const shown: BoardListing[] = [];
  const complete = Promise.withResolvers<void>();
  const leave = new AbortController();
  watchArtifacts({
    target: { workspaceRoot: "/p", folder: "main" },
    files: { list: async (_cwd, path) => folders.get(path) ?? null },
    listOnHost: async () => null,
    onScreen: () => ({ deep: ["artifacts/T-199", "review/T-199"], shallow: [] }),
    active: () => true,
    held: null,
    publish: (listing) => {
      shown.push(listing);
      if (listing.complete) complete.resolve();
    },
    signal: leave.signal,
  });
  await complete.promise;
  leave.abort();
  const first = shown.find((listing) => listing.index.byPath.has("artifacts/T-199/run/proof.txt"));
  expect(first?.complete).toBe(false);
});

it("preserves lane and round when desktop locates project-relative review evidence paths", () => {
  const roots = [{ cwd: "/work/project", label: "project", ticketKey: null, base: null }];
  const located = locateReviewEvidenceEntries(
    [
      {
        path: "artifacts/T-288/review-ponytail-review-r0.md",
        absolutePath:
          "/work/project/.agentboard/t3-board/artifacts/T-288/review-ponytail-review-r0.md",
      },
      {
        path: "artifacts/T-288/review-ponytail-review-r1.md",
        absolutePath:
          "/work/project/.agentboard/t3-board/artifacts/T-288/review-ponytail-review-r1.md",
      },
      {
        path: "artifacts/T-288/cloud/run-1/review-ponytail-review-r1.md",
        absolutePath:
          "/work/project/.agentboard/t3-board/artifacts/T-288/cloud/run-1/review-ponytail-review-r1.md",
      },
    ],
    roots,
  );
  expect(located).toEqual({
    cwd: "/work/project",
    entries: [
      {
        path: ".agentboard/t3-board/artifacts/T-288/review-ponytail-review-r0.md",
        lane: "ponytail-review",
        round: 0,
      },
      {
        path: ".agentboard/t3-board/artifacts/T-288/review-ponytail-review-r1.md",
        lane: "ponytail-review",
        round: 1,
      },
    ],
  });
  const key = reviewEvidenceKey(EnvironmentId.make("env-1"), located!.cwd, located!.entries);
  expect(JSON.parse(key)).toEqual(["env-1", "/work/project", located!.entries]);
  const texts = [
    "Head: 1111111\nRound: 0\nFindings: P0=0 P1=1",
    "Head: abcdef1234567\nRound: 1\nFindings: P0=0 P1=0",
  ];
  const parsed = located!.entries.map((entry, i) =>
    parseReviewEvidence(entry.lane, texts[i]!, entry.round),
  );
  const ticket = {
    key: "T-288",
    title: "Supervised",
    stage: "pr" as const,
    pr: 42,
    headSha: "abcdef1234567",
    fixRounds: 1,
  };
  expect(
    missingKeys(
      evaluateReadiness({
        ticket,
        tickets: [ticket],
        evidence: [
          "artifacts/T-288/readme-check.txt",
          "artifacts/T-288/review-ponytail-review-r0.md",
          "artifacts/T-288/review-ponytail-review-r1.md",
        ],
        live: {
          state: "open",
          checksState: "passing",
          mergeability: "mergeable",
          headSha: "abcdef1234567",
          checks: [
            {
              name: "test",
              status: "success",
              description: null,
              url: null,
              required: false,
              placeholder: false,
              runningSince: null,
            },
          ],
          url: "https://github.com/acme/app/pull/42",
          size: null,
        },
        ciLocal: null,
        smoke: { kind: "read", surface: "T3 browser", flagged: [] },
        reviewEnabled: true,
        supervised: true,
        reviewEvidence: parsed,
        requiredLanes: ["ponytail-review"],
        mergeOrderNote: null,
        reviewRoles: new Set(["reviewer"]),
        now: Date.parse("2027-01-02T12:00:00Z"),
      }),
    ),
  ).toEqual([]);
});
