import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

import { ago } from "./ago";
import { AntigravityProject } from "./board";

export const CLOUD_RUNS_FILE = "cloud-runs.json";

export const CloudDriver = Schema.Literals(["claudeAgent", "antigravity"]);
export type CloudDriver = typeof CloudDriver.Type;

const Text = Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(300));
const Instant = Schema.String.check(
  Schema.makeFilter((text) => !Number.isNaN(Date.parse(text)), { message: "must be an ISO time" }),
);
const Session = Schema.String.check(Schema.isPattern(/^(cse|session)_[A-Za-z0-9]+$/));
const ConversationId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
);
const optional = Schema.optionalKey;

/** The run's branch in the lab repo: `run/<owner>-<repo>/<board>/<ticket>/<run id>`. */
export const LabBranch = Schema.String.check(
  Schema.isPattern(
    /^run\/[A-Za-z0-9._-]+\/[a-z0-9-]+\/[A-Za-z0-9-]+\/[A-Za-z0-9][A-Za-z0-9-]{0,79}$/,
  ),
);

const base = {
  /** `<ticket>-<role>-<n>`, also the run's folder name under `artifacts/<ticket>/cloud/`. */
  id: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/)),
  ticket: Text,
  role: Text,
  /** Missing on legacy Claude records; defaults to `"claudeAgent"` via `cloudRunDriver()`. */
  driver: optional(CloudDriver),
  /** Model slug the run launched with; missing on legacy records. */
  model: optional(Text),
  round: optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  branch: optional(Text),
  /** The board app watches this branch and wakes the orchestrator when it moves. */
  lab: optional(LabBranch),
  startedAt: Instant,
  /** When the orchestrator last asked the cloud about this run. */
  checkedAt: Instant,
  /** What the orchestrator read in the run's log when it went Unknown, oldest first. It appends; the board only shows them. */
  checkIns: optional(
    Schema.Array(Schema.Struct({ at: Instant, note: Text })).check(Schema.isMaxLength(50)),
  ),
};

export const CloudRun = Schema.Union([
  Schema.Struct({ ...base, state: Schema.Literal("blocked"), reason: Text }),
  Schema.Struct({
    ...base,
    state: Schema.Literal("starting"),
    conversation: optional(ConversationId),
    project: optional(AntigravityProject),
  }),
  Schema.Struct({
    ...base,
    driver: optional(Schema.Literal("claudeAgent")),
    state: Schema.Literal("running"),
    session: Session,
    /** When the run last pushed progress to its branch. */
    activeAt: Instant,
    doing: optional(Text),
  }),
  Schema.Struct({
    ...base,
    driver: Schema.Literal("antigravity"),
    state: Schema.Literal("running"),
    conversation: ConversationId,
    project: optional(AntigravityProject),
    /** When the run last pushed progress to its branch. */
    activeAt: Instant,
    doing: optional(Text),
  }),
  // Older boards recorded many finished runs without their session, so only a live run needs one.
  Schema.Struct({
    ...base,
    state: Schema.Literal("done"),
    session: optional(Session),
    conversation: optional(ConversationId),
    project: optional(AntigravityProject),
    finishedAt: Instant,
  }),
  Schema.Struct({
    ...base,
    state: Schema.Literal("failed"),
    reason: Text,
    session: optional(Session),
    conversation: optional(ConversationId),
    project: optional(AntigravityProject),
    finishedAt: optional(Instant),
  }),
]);
export type CloudRun = typeof CloudRun.Type;

const decodeFile = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Array(Schema.Unknown)));
const decodeId = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }));
const decodeRun = Schema.decodeUnknownResult(CloudRun);
const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1();
const MAX_PROBLEMS = 5;

export interface ParsedCloudRuns {
  /** Null when the file is not a JSON array, so the board keeps the last runs it could read. */
  readonly runs: ReadonlyArray<CloudRun> | null;
  readonly problems: ReadonlyArray<string>;
}

/** Decodes `cloud-runs.json` one record at a time, so a bad record hides only itself. */
export function parseCloudRuns(text: string): ParsedCloudRuns {
  const file = decodeFile(text);
  if (Result.isFailure(file)) {
    return { runs: null, problems: [`${CLOUD_RUNS_FILE} is not a JSON array`] };
  }
  const runs: CloudRun[] = [];
  const problems: string[] = [];
  file.success.forEach((entry, index) => {
    const id = Option.match(decodeId(entry), {
      onNone: () => `#${index}`,
      onSome: (named) => named.id.slice(0, 40),
    });
    const skip = (why: string) => {
      if (problems.length < MAX_PROBLEMS) problems.push(`${CLOUD_RUNS_FILE} "${id}" ${why}`);
    };
    const decoded = decodeRun(entry, { errors: "all" });
    if (Result.isFailure(decoded)) {
      skip(
        formatIssues(decoded.failure.issue)
          .issues.map((issue) => `${issue.path?.join(".") || "(record)"} ${issue.message}`)
          .join("; "),
      );
    } else if (runs.some((run) => run.id === decoded.success.id)) {
      skip("id is used by an earlier record");
    } else runs.push(decoded.success);
  });
  return { runs, problems };
}

export const cloudRunDriver = (run: CloudRun): CloudDriver => run.driver ?? "claudeAgent";

export interface CloudRunLink {
  readonly url: string;
  readonly label: "Open in Claude" | "Open in Antigravity";
  readonly resumeCommand?: string;
}

const quoteProjectArg = (value: string) =>
  /^[A-Za-z0-9._/-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;

/** Built strictly from validated provider ids, never from a raw link in `cloud-runs.json`. */
export function cloudRunLink(run: CloudRun): CloudRunLink | null {
  if (cloudRunDriver(run) === "antigravity") {
    if (!("conversation" in run) || run.conversation === undefined) return null;
    const project =
      "project" in run && run.project !== undefined
        ? ` --project=${quoteProjectArg(run.project)}`
        : "";
    return {
      url: "https://antigravity.google.com",
      label: "Open in Antigravity",
      resumeCommand: `agy --remote-agent${project} --conversation=${run.conversation}`,
    };
  }
  return "session" in run && run.session !== undefined
    ? {
        url: `https://claude.ai/code/session_${run.session.replace(/^(cse|session)_/, "")}`,
        label: "Open in Claude",
      }
    : null;
}

export const claudeUrl = (run: CloudRun): string | null =>
  cloudRunDriver(run) === "claudeAgent" ? (cloudRunLink(run)?.url ?? null) : null;

/** Two missed 10-minute checks, or a run that stopped pushing progress after its steps. */
export const UNKNOWN_AFTER_MS = 25 * 60_000;

/** The older of a live run's two clocks: the orchestrator's last check, and for a running run its branch's last push. */
const staleSince = (run: CloudRun & { readonly state: "starting" | "running" }) =>
  run.state === "running" && Date.parse(run.activeAt) < Date.parse(run.checkedAt)
    ? run.activeAt
    : run.checkedAt;

/**
 * Whether a live run reads Unknown. That is when its orchestrator is down, so nothing checks it, or
 * when it has had no update for 25 minutes. The orchestrator's check-in starts at the same state.
 */
export function isUnknown(run: CloudRun, now: number, orchestratorDown: boolean): boolean {
  if (run.state !== "starting" && run.state !== "running") return false;
  return orchestratorDown || now - Date.parse(staleSince(run)) > UNKNOWN_AFTER_MS;
}

export interface CloudStatus {
  readonly unknown: boolean;
  /** The chip's word. */
  readonly word: string;
  /** The card's second line, which says how old its news is. */
  readonly line: string;
}

export function cloudStatus(run: CloudRun, now: number, orchestratorDown: boolean): CloudStatus {
  if (
    (run.state === "starting" || run.state === "running") &&
    isUnknown(run, now, orchestratorDown)
  ) {
    return {
      unknown: true,
      word: "Unknown",
      line: orchestratorDown
        ? "The orchestrator is stopped, so nothing checks this run"
        : `No update since ${ago(staleSince(run), now)}`,
    };
  }
  switch (run.state) {
    case "blocked":
      return { unknown: false, word: "Blocked", line: run.reason };
    case "starting":
      return { unknown: false, word: "Starting", line: `Checked ${ago(run.checkedAt, now)}` };
    case "running":
      return {
        unknown: false,
        word: "Working",
        line: `${run.doing ?? "Running"} · last push ${ago(run.activeAt, now)}`,
      };
    case "done":
      return { unknown: false, word: "Done", line: `Finished ${ago(run.finishedAt, now)}` };
    case "failed":
      return { unknown: false, word: "Failed", line: run.reason };
  }
}
