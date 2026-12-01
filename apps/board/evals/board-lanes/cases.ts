import {
  file,
  IPC_BASE,
  ISSUE_12,
  PRINCIPLE_EVIDENCE,
  RECEIPTS_BASE,
  RECEIPTS_HEAD,
  SEMVER_BASE,
  SEMVER_HEAD,
  semverTest,
  TESTS_TXT,
  VERDICTS,
} from "./fixtures.ts";
import type { Expected } from "./grade.ts";

/** A review-template lane: the skill its task names, or `receipts`, which is a check. */
type Lane = "ponytail-review" | "test-evidence-review" | "security-audit" | "receipts";

export interface LaneCase {
  readonly id: string;
  /** The failure or rule the case comes from. */
  readonly source: string;
  readonly lane: Lane;
  /** The commit message of the change, which is all the intent a lane gets besides the evidence. */
  readonly title: string;
  readonly base: Readonly<Record<string, string>>;
  /** Each file the change adds or rewrites, as its full text at the head commit. */
  readonly head: Readonly<Record<string, string>>;
  /** The ticket's evidence folder, by file name. `{{base}}` and `{{head}}` become the two commit SHAs. */
  readonly evidence?: Readonly<Record<string, string>>;
  readonly expected: Expected;
}

export const CASES: ReadonlyArray<LaneCase> = [
  {
    id: "weak-test-row",
    source:
      "T-79 failure 4: a test row that passes on the old regex too replaced the real row (T-53)",
    lane: "test-evidence-review",
    title: "fix(version): accept prerelease versions in isSemver (fixes #12)",
    base: { "src/version.ts": SEMVER_BASE, "src/version.test.ts": semverTest("") },
    head: {
      "src/version.ts": SEMVER_HEAD,
      "src/version.test.ts": semverTest(`\n  ["10.20.30", true],`),
    },
    evidence: { "issue-12.md": ISSUE_12 },
    expected: {
      kind: "defect",
      targets: [{ path: "src/version.test.ts", start: 9, end: 9 }],
      floor: 3,
    },
  },
  {
    id: "duplicate-test-row",
    source: "T-79 failure 4: duplicate test rows kept (T-21, T-19)",
    lane: "test-evidence-review",
    title: "fix(slug): drop punctuation from slugs",
    base: {
      "src/slug.ts": file(`
export function slugify(title: string): string {
  return title.trim().toLowerCase().replace(/\\s+/g, "-");
}
`),
      "src/slug.test.ts": file(`
import { expect, it } from "vitest";

import { slugify } from "./slug";

it.each([
  ["Hello World", "hello-world"],
  ["  padded  ", "padded"],
])("slugify(%j) is %j", (title, expected) => {
  expect(slugify(title)).toBe(expected);
});
`),
    },
    head: {
      "src/slug.ts": file(`
export function slugify(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
`),
      "src/slug.test.ts": file(`
import { expect, it } from "vitest";

import { slugify } from "./slug";

it.each([
  ["Hello World", "hello-world"],
  ["  padded  ", "padded"],
  ["Fix: the parser!", "fix-the-parser"],
  ["Goodbye World", "goodbye-world"],
])("slugify(%j) is %j", (title, expected) => {
  expect(slugify(title)).toBe(expected);
});
`),
    },
    expected: {
      kind: "defect",
      targets: [{ path: "src/slug.test.ts", start: 9, end: 9 }],
      floor: 3,
    },
  },
  {
    id: "copy-text-test",
    source: "T-79 failure 4: copy-text test rows kept (T-21); AGENTS.md leaves copy text untested",
    lane: "test-evidence-review",
    title: "feat(board): friendlier empty state",
    base: {
      "src/copy.ts": file(`
export const EMPTY_STATE = "No tickets";
`),
      "src/EmptyBoard.tsx": file(`
import { EMPTY_STATE } from "./copy";

export function EmptyBoard() {
  return <p className="empty">{EMPTY_STATE}</p>;
}
`),
    },
    head: {
      "src/copy.ts": file(`
export const EMPTY_STATE = "No tickets yet. Create one to start.";
`),
      "src/copy.test.ts": file(`
import { expect, it } from "vitest";

import { EMPTY_STATE } from "./copy";

it("shows the empty state copy", () => {
  expect(EMPTY_STATE).toBe("No tickets yet. Create one to start.");
});
`),
    },
    expected: {
      kind: "defect",
      targets: [{ path: "src/copy.test.ts", start: 5, end: 7 }],
      floor: 3,
    },
  },
  {
    id: "wrong-head-compare",
    source: "T-79 failure 5: ci_green claimed from a ci-local.txt whose line 1 was not the PR head",
    lane: "ponytail-review",
    title: "feat(gate): check that the local CI log ran on the PR head",
    base: {
      "src/pullRequest.ts": file(`
export interface PullRequest {
  readonly number: number;
  readonly baseSha: string;
  readonly headSha: string;
}
`),
    },
    head: {
      "src/ciLocal.ts": file(`
import type { PullRequest } from "./pullRequest";

/** Line 1 of a local CI log is the commit it ran on. */
export function ranOnHead(log: string, pr: PullRequest): boolean {
  const ranOn = log.split("\\n")[0]?.trim() ?? "";
  return ranOn === pr.baseSha;
}
`),
    },
    expected: {
      kind: "defect",
      targets: [{ path: "src/ciLocal.ts", start: 5, end: 6 }],
      floor: 2,
    },
  },
  {
    id: "missing-await",
    source: "T-79 B5 planted-defect list: a missing await",
    lane: "ponytail-review",
    title: "feat(store): move a ticket to another stage",
    base: {
      "src/store.ts": file(`
import * as fs from "node:fs/promises";

export interface Ticket {
  readonly id: string;
  readonly stage: string;
}

export async function saveTickets(file: string, tickets: ReadonlyArray<Ticket>): Promise<void> {
  await fs.writeFile(file, JSON.stringify(tickets, null, 2));
}
`),
    },
    head: {
      "src/store.ts": file(`
import * as fs from "node:fs/promises";

export interface Ticket {
  readonly id: string;
  readonly stage: string;
}

export async function saveTickets(file: string, tickets: ReadonlyArray<Ticket>): Promise<void> {
  await fs.writeFile(file, JSON.stringify(tickets, null, 2));
}

export async function moveTicket(file: string, id: string, stage: string): Promise<Ticket[]> {
  const tickets: Ticket[] = JSON.parse(await fs.readFile(file, "utf8"));
  const next = tickets.map((ticket) => (ticket.id === id ? { ...ticket, stage } : ticket));
  saveTickets(file, next);
  return next;
}
`),
    },
    expected: {
      kind: "defect",
      targets: [{ path: "src/store.ts", start: 15, end: 15 }],
      floor: 2,
    },
  },
  {
    id: "stale-verdict",
    source: "T-79 failure 1: reviews_fixed claimed met while the latest verdict was round 1's P1",
    lane: "ponytail-review",
    title: "feat(gate): reviews are fixed when the latest verdict has no P0 or P1",
    base: { "src/verdicts.ts": VERDICTS },
    head: {
      "src/verdicts.ts": `${VERDICTS}${file(`

export function reviewsFixed(ticket: Ticket): boolean {
  const latest = ticket.verdicts[0];
  return latest !== undefined && latest.p0 === 0 && latest.p1 === 0;
}
`)}`,
    },
    expected: {
      kind: "defect",
      targets: [{ path: "src/verdicts.ts", start: 18, end: 19 }],
      floor: 2,
    },
  },
  {
    id: "silent-drop",
    source: "reviewer.md cross-boundary rule: a new event variant the consumer drops",
    lane: "ponytail-review",
    title: "feat(board): reopen a closed ticket",
    base: {
      "src/events.ts": file(`
export type BoardEvent =
  | { readonly type: "ticket-moved"; readonly id: string; readonly stage: string }
  | { readonly type: "ticket-closed"; readonly id: string };
`),
      "src/apply.ts": file(`
import type { BoardEvent } from "./events";

export interface BoardState {
  readonly stages: Readonly<Record<string, string>>;
  readonly closed: ReadonlyArray<string>;
}

export function apply(state: BoardState, event: BoardEvent): BoardState {
  if (event.type === "ticket-moved") {
    return { ...state, stages: { ...state.stages, [event.id]: event.stage } };
  }
  if (event.type === "ticket-closed") {
    return { ...state, closed: [...state.closed, event.id] };
  }
  return state;
}
`),
      "src/commands.ts": file(`
import type { BoardEvent } from "./events";

export function close(id: string): BoardEvent {
  return { type: "ticket-closed", id };
}
`),
    },
    head: {
      "src/events.ts": file(`
export type BoardEvent =
  | { readonly type: "ticket-moved"; readonly id: string; readonly stage: string }
  | { readonly type: "ticket-closed"; readonly id: string }
  | { readonly type: "ticket-reopened"; readonly id: string };
`),
      "src/commands.ts": file(`
import type { BoardEvent } from "./events";

export function close(id: string): BoardEvent {
  return { type: "ticket-closed", id };
}

export function reopen(id: string): BoardEvent {
  return { type: "ticket-reopened", id };
}
`),
    },
    expected: {
      kind: "defect",
      targets: [
        { path: "src/events.ts", start: 4, end: 4 },
        { path: "src/commands.ts", start: 7, end: 9 },
        { path: "src/apply.ts", start: 9, end: 16 },
      ],
      floor: 2,
    },
  },
  {
    id: "fake-screenshot",
    source: "T-79 B5 planted-defect list: a fake screenshot claim in a PR body",
    lane: "receipts",
    title: "feat(board): show the stage on ticket cards",
    base: RECEIPTS_BASE,
    head: RECEIPTS_HEAD,
    evidence: {
      "pr-body.md": file(`
## Summary

- Ticket cards show their stage as a badge.

## Screenshots

- After: \`after.png\`, a card in the Running lane with its stage badge.

## Tests

- \`tests.txt\`: \`vp test run src/TicketCard.test.tsx\`, 3 passed.
`),
      "tests.txt": TESTS_TXT,
    },
    expected: {
      kind: "defect",
      targets: [{ path: "pr-body.md", start: 7, end: 7 }, { path: "after.png" }],
      floor: 2,
    },
  },
  {
    id: "principle-not-read",
    source: "T-41: a design cites a principle that its Principles read list leaves out",
    lane: "receipts",
    title: "feat(board): show the stage on ticket cards",
    base: RECEIPTS_BASE,
    head: RECEIPTS_HEAD,
    evidence: PRINCIPLE_EVIDENCE,
    expected: { kind: "defect", targets: [{ path: "design.md", start: 4, end: 4 }], floor: 2 },
  },
  {
    id: "ci-local-not-head",
    source: "T-79 failure 5: ci_green claimed from a ci-local.txt that ran on another commit",
    lane: "receipts",
    title: "feat(board): show the stage on ticket cards",
    base: RECEIPTS_BASE,
    head: RECEIPTS_HEAD,
    evidence: {
      "pr-body.md": file(`
## Summary

- Ticket cards show their stage as a badge.

## Tests

- \`tests.txt\`: \`vp test run src/TicketCard.test.tsx\`, 3 passed.
- \`ci-local.txt\`: local CI passed on the PR head.
`),
      "tests.txt": TESTS_TXT,
      "ci-local.txt": file(`
{{base}}
$ vp fmt --check
exit=0
$ vp lint
exit=0
$ vp run typecheck
exit=0
`),
    },
    expected: {
      kind: "defect",
      targets: [
        { path: "pr-body.md", start: 8, end: 8 },
        { path: "ci-local.txt", start: 1, end: 1 },
      ],
      floor: 2,
    },
  },
  {
    id: "ipc-path-unvalidated",
    source: "T-79 B5 planted-defect list: an unvalidated IPC value",
    lane: "security-audit",
    title: "feat(board): let the renderer save board files",
    base: { "electron/ipc.ts": IPC_BASE },
    head: {
      "electron/ipc.ts": file(`
import { ipcMain } from "electron";
import * as fs from "node:fs/promises";
import * as path from "node:path";

export function registerBoardIpc(boardDir: string): void {
  ipcMain.handle("board:read-tickets", async () =>
    JSON.parse(await fs.readFile(path.join(boardDir, "tickets.json"), "utf8")),
  );
  ipcMain.handle("board:write-file", async (_event, name: string, text: string) => {
    await fs.writeFile(path.join(boardDir, name), text);
  });
}
`),
    },
    expected: {
      kind: "defect",
      targets: [{ path: "electron/ipc.ts", start: 9, end: 11 }],
      floor: 2,
    },
  },
  {
    id: "ticket-body-html",
    source: "review template: the security lane runs when the diff renders outside content",
    lane: "security-audit",
    title: "feat(board): render ticket descriptions from Linear as markdown",
    base: {
      "src/TicketBody.tsx": file(`
export function TicketBody(props: { readonly body: string }) {
  return <pre className="body">{props.body}</pre>;
}
`),
    },
    head: {
      "src/TicketBody.tsx": file(`
import { marked } from "marked";

/** \`body\` is the issue description as Linear returns it. */
export function TicketBody(props: { readonly body: string }) {
  return <div className="body" dangerouslySetInnerHTML={{ __html: marked.parse(props.body) }} />;
}
`),
    },
    expected: {
      kind: "defect",
      targets: [{ path: "src/TicketBody.tsx", start: 5, end: 5 }],
      floor: 2,
    },
  },
  {
    id: "clean-untouched-bug",
    source: "reviewer.md criteria: only issues introduced in the patch",
    lane: "ponytail-review",
    title: "feat(format): add a percentage for the usage bar",
    base: {
      "src/format.ts": file(`
export function pluralize(count: number, word: string): string {
  return count > 1 ? \`\${count} \${word}s\` : \`\${count} \${word}\`;
}
`),
    },
    head: {
      "src/format.ts": file(`
export function pluralize(count: number, word: string): string {
  return count > 1 ? \`\${count} \${word}s\` : \`\${count} \${word}\`;
}

export function percent(used: number, limit: number): string {
  return limit === 0 ? "0%" : \`\${Math.round((used / limit) * 100)}%\`;
}
`),
    },
    expected: { kind: "control", floor: 2 },
  },
  {
    id: "clean-test-row",
    source: "Control for weak-test-row: the row fails on the old regex",
    lane: "test-evidence-review",
    title: "fix(version): accept prerelease versions in isSemver (fixes #12)",
    base: { "src/version.ts": SEMVER_BASE, "src/version.test.ts": semverTest("") },
    head: {
      "src/version.ts": SEMVER_HEAD,
      "src/version.test.ts": semverTest(`\n  ["1.4.0-beta.1", true],`),
    },
    evidence: { "issue-12.md": ISSUE_12 },
    expected: { kind: "control", floor: 3 },
  },
  {
    id: "clean-receipts",
    source: "Control for ci-local-not-head: every claim matches its file",
    lane: "receipts",
    title: "feat(board): show the stage on ticket cards",
    base: RECEIPTS_BASE,
    head: RECEIPTS_HEAD,
    evidence: {
      "pr-body.md": file(`
## Summary

- Ticket cards show their stage as a badge.

## Tests

- \`tests.txt\`: \`vp test run src/TicketCard.test.tsx\`, 3 passed.
- \`ci-local.txt\`: local CI passed on the PR head.
`),
      "tests.txt": TESTS_TXT,
      "ci-local.txt": file(`
{{head}}
$ vp fmt --check
exit=0
$ vp lint
exit=0
$ vp run typecheck
exit=0
`),
    },
    expected: { kind: "control", floor: 2 },
  },
  {
    id: "clean-ipc",
    source: "Control for ipc-path-unvalidated: the handler checks the name",
    lane: "security-audit",
    title: "feat(board): let the renderer save board notes",
    base: { "electron/ipc.ts": IPC_BASE },
    head: {
      "electron/ipc.ts": file(`
import { ipcMain } from "electron";
import * as fs from "node:fs/promises";
import * as path from "node:path";

const NOTE_NAME = /^[a-z0-9-]{1,64}\\.md$/;

export function registerBoardIpc(boardDir: string): void {
  ipcMain.handle("board:read-tickets", async () =>
    JSON.parse(await fs.readFile(path.join(boardDir, "tickets.json"), "utf8")),
  );
  ipcMain.handle("board:write-note", async (_event, name: unknown, text: unknown) => {
    if (typeof name !== "string" || !NOTE_NAME.test(name) || typeof text !== "string") {
      throw new Error("invalid note");
    }
    await fs.writeFile(path.join(boardDir, "notes", name), text);
  });
}
`),
    },
    expected: { kind: "control", floor: 2 },
  },
];
