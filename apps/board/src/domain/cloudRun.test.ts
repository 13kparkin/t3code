import { describe, expect, it } from "vite-plus/test";

import { claudeUrl, type CloudRun, isUnknown, parseCloudRuns } from "./cloudRun";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const base = {
  id: "T-1-task-1",
  ticket: "T-1",
  role: "task",
  startedAt: minutesAgo(60),
  checkedAt: minutesAgo(5),
};
const running = { ...base, state: "running", session: "cse_01Abc", activeAt: minutesAgo(5) };

describe("cloud-runs.json", () => {
  it.each([
    { name: "a running run", records: [running], ids: ["T-1-task-1"], problems: 0 },
    {
      name: "a bad record beside a good one hides only itself",
      records: [running, { ...base, id: "T-1-task-2", state: "running" }],
      ids: ["T-1-task-1"],
      problems: 1,
    },
    {
      name: "done with no session, as most older records are",
      records: [{ ...base, state: "done", finishedAt: minutesAgo(1) }],
      ids: ["T-1-task-1"],
      problems: 0,
    },
    {
      name: "blocked with no reason",
      records: [{ ...base, state: "blocked" }],
      ids: [],
      problems: 1,
    },
    {
      name: "a session id that is a link",
      records: [{ ...running, session: "https://evil.example/x" }],
      ids: [],
      problems: 1,
    },
    { name: "an id with a slash", records: [{ ...running, id: "../x" }], ids: [], problems: 1 },
    { name: "a repeated id", records: [running, running], ids: ["T-1-task-1"], problems: 1 },
    {
      name: "check-ins the orchestrator appended",
      records: [{ ...running, checkIns: [{ at: minutesAgo(1), note: "Was running tests" }] }],
      ids: ["T-1-task-1"],
      problems: 0,
    },
    {
      name: "a check-in with no time",
      records: [{ ...running, checkIns: [{ note: "Was running tests" }] }],
      ids: [],
      problems: 1,
    },
    {
      name: "an unknown key the orchestrator adds",
      records: [{ ...running, trigger: "trig_1" }],
      ids: ["T-1-task-1"],
      problems: 0,
    },
  ])("$name", ({ records, ids, problems }) => {
    const parsed = parseCloudRuns(JSON.stringify(records));
    expect(parsed.runs?.map((run) => run.id)).toEqual(ids);
    expect(parsed.problems).toHaveLength(problems);
  });

  it("a file that is not an array keeps the last runs and names one problem", () => {
    expect(parseCloudRuns("{")).toEqual({
      runs: null,
      problems: ["cloud-runs.json is not a JSON array"],
    });
  });
});

describe("a cloud run reads Unknown", () => {
  const run = (fields: typeof base & { readonly state: string }): CloudRun => {
    const [parsed] = parseCloudRuns(JSON.stringify([fields])).runs ?? [];
    if (parsed === undefined) throw new Error("the fixture does not parse");
    return parsed;
  };
  it.each([
    { name: "checked and pushed 5 min ago", fields: running, down: false, unknown: false },
    {
      name: "checked and pushed 24 min ago",
      fields: { ...running, checkedAt: minutesAgo(24), activeAt: minutesAgo(24) },
      down: false,
      unknown: false,
    },
    {
      name: "a push 26 min ago written with a +01:00 offset",
      fields: {
        ...running,
        activeAt: new Date(NOW - 26 * 60_000 + 3_600_000).toISOString().replace("Z", "+01:00"),
      },
      down: false,
      unknown: true,
    },
    {
      name: "not checked for 26 min",
      fields: { ...running, checkedAt: minutesAgo(26) },
      down: false,
      unknown: true,
    },
    {
      name: "checked, but its branch has not moved for 26 min",
      fields: { ...running, activeAt: minutesAgo(26) },
      down: false,
      unknown: true,
    },
    { name: "its orchestrator is stopped", fields: running, down: true, unknown: true },
    {
      name: "a starting run not checked for 26 min",
      fields: { ...base, state: "starting", checkedAt: minutesAgo(26) },
      down: false,
      unknown: true,
    },
    {
      name: "a done run, long unchecked, with its orchestrator stopped",
      fields: {
        ...base,
        state: "done",
        session: "cse_1",
        finishedAt: minutesAgo(90),
        checkedAt: minutesAgo(90),
      },
      down: true,
      unknown: false,
    },
  ])("$name: $unknown", ({ fields, down, unknown }) => {
    expect(isUnknown(run(fields), NOW, down)).toBe(unknown);
  });
});

it.each([
  { session: "cse_01WWN1ih4h", link: "https://claude.ai/code/session_01WWN1ih4h" },
  { session: undefined, link: null },
])("the Claude link for session $session is $link", ({ session, link }) => {
  const [run] =
    parseCloudRuns(
      JSON.stringify([{ ...base, state: "done", session, finishedAt: base.checkedAt }]),
    ).runs ?? [];
  expect(run === undefined ? "no run" : claudeUrl(run)).toBe(link);
});
