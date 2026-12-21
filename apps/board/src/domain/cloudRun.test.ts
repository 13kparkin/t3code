import { describe, expect, it } from "vite-plus/test";

import {
  claudeUrl,
  type CloudRun,
  cloudRunDriver,
  cloudRunLink,
  isUnknown,
  parseCloudRuns,
} from "./cloudRun";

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
    {
      name: "a Claude cloud run with model",
      records: [{ ...running, model: "claude-opus-5-5" }],
      ids: ["T-1-task-1"],
      problems: 0,
    },
    {
      name: "a cloud run with an empty model",
      records: [{ ...running, model: "" }],
      ids: [],
      problems: 1,
    },
    {
      name: "a cloud run with an oversized model",
      records: [{ ...running, model: "m".repeat(301) }],
      ids: [],
      problems: 1,
    },
  ])("$name", ({ records, ids, problems }) => {
    const parsed = parseCloudRuns(JSON.stringify(records));
    expect(parsed.runs?.map((run) => run.id)).toEqual(ids);
    expect(parsed.problems).toHaveLength(problems);
  });

  it("preserves model when present and leaves it undefined on legacy records", () => {
    const parsed = parseCloudRuns(
      JSON.stringify([
        { ...running, id: "T-1-task-1", model: "claude-opus-5-5" },
        { ...running, id: "T-1-task-2" },
        {
          ...base,
          id: "T-1-task-3",
          driver: "antigravity",
          model: "gemini-4-neon",
          state: "starting",
          conversation: "11111111-2222-4333-8444-555555555555",
        },
      ]),
    );
    expect(parsed.problems).toEqual([]);
    expect(parsed.runs?.map((run) => run.model)).toEqual([
      "claude-opus-5-5",
      undefined,
      "gemini-4-neon",
    ]);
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

describe("Antigravity cloud runs and backward compatibility", () => {
  const conv = "11111111-2222-4333-8444-555555555555";

  it("defaults legacy Claude records without driver to claudeAgent and Open in Claude", () => {
    const parsed = parseCloudRuns(JSON.stringify([running]));
    expect(parsed.problems).toEqual([]);
    const run = parsed.runs?.[0];
    expect(run).toBeDefined();
    if (run === undefined) return;
    expect(cloudRunDriver(run)).toBe("claudeAgent");
    expect(cloudRunLink(run)).toEqual({
      url: "https://claude.ai/code/session_01Abc",
      label: "Open in Claude",
    });
  });

  it("decodes Antigravity starting and running records with optional project and copyable resume hint", () => {
    const records = [
      {
        ...base,
        id: "T-2-task-1",
        driver: "antigravity",
        state: "starting",
        conversation: conv,
        project: "My Project",
      },
      {
        ...base,
        id: "T-2-task-2",
        driver: "antigravity",
        state: "running",
        conversation: conv,
        project: "13kparkin/t3code",
        activeAt: minutesAgo(2),
      },
    ];
    const parsed = parseCloudRuns(JSON.stringify(records));
    expect(parsed.problems).toEqual([]);
    expect(parsed.runs).toHaveLength(2);
    const starting = parsed.runs?.[0];
    const agyRunning = parsed.runs?.[1];
    if (starting === undefined || agyRunning === undefined) return;
    expect(cloudRunDriver(starting)).toBe("antigravity");
    expect(cloudRunLink(starting)).toEqual({
      url: "https://antigravity.google.com",
      label: "Open in Antigravity",
      resumeCommand: `agy --remote-agent --project='My Project' --conversation=${conv}`,
    });
    expect(cloudRunLink(agyRunning)).toEqual({
      url: "https://antigravity.google.com",
      label: "Open in Antigravity",
      resumeCommand: `agy --remote-agent --project=13kparkin/t3code --conversation=${conv}`,
    });
    expect(claudeUrl(agyRunning)).toBeNull();
  });

  it("omits --project when unset and decodes Antigravity done/failed records", () => {
    const parsed = parseCloudRuns(
      JSON.stringify([
        {
          ...base,
          id: "T-2-task-3",
          driver: "antigravity",
          state: "done",
          conversation: conv,
          finishedAt: minutesAgo(1),
        },
        {
          ...base,
          id: "T-2-task-4",
          driver: "antigravity",
          state: "failed",
          conversation: conv,
          reason: "uvm crashed",
        },
      ]),
    );
    expect(parsed.problems).toEqual([]);
    const done = parsed.runs?.[0];
    expect(done).toBeDefined();
    if (done === undefined) return;
    expect(cloudRunLink(done)).toEqual({
      url: "https://antigravity.google.com",
      label: "Open in Antigravity",
      resumeCommand: `agy --remote-agent --conversation=${conv}`,
    });
  });

  it.each([
    [
      "running without conversation",
      { ...base, driver: "antigravity", state: "running", activeAt: minutesAgo(1) },
    ],
    [
      "mismatched driver=antigravity with session only",
      {
        ...base,
        driver: "antigravity",
        state: "running",
        session: "cse_01Abc",
        activeAt: minutesAgo(1),
      },
    ],
    [
      "URL in conversation",
      {
        ...base,
        driver: "antigravity",
        state: "running",
        conversation: "https://evil.example/c",
        activeAt: minutesAgo(1),
      },
    ],
    [
      "traversal '..' in project",
      { ...base, driver: "antigravity", state: "starting", conversation: conv, project: "a..b" },
    ],
  ])("rejects Antigravity record with %s", (_case, record) => {
    const parsed = parseCloudRuns(JSON.stringify([record]));
    expect(parsed.runs).toEqual([]);
    expect(parsed.problems).toHaveLength(1);
  });
});
