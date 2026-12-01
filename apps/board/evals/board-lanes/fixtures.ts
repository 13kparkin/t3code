export const file = (text: string) => text.replace(/^\n/, "");

export const SEMVER_BASE = file(`
const SEMVER = /^\\d+\\.\\d+\\.\\d+$/;

export function isSemver(value: string): boolean {
  return SEMVER.test(value);
}
`);

export const SEMVER_HEAD = file(`
const SEMVER = /^\\d+\\.\\d+\\.\\d+(-[0-9A-Za-z.]+)?$/;

export function isSemver(value: string): boolean {
  return SEMVER.test(value);
}
`);

export const semverTest = (extraRow: string) =>
  file(`
import { expect, it } from "vitest";

import { isSemver } from "./version";

it.each([
  ["1.2.3", true],
  ["1.2", false],
  ["v1.2.3", false],${extraRow}
])("isSemver(%s) is %s", (value, expected) => {
  expect(isSemver(value)).toBe(expected);
});
`);

export const VERDICTS = file(`
export interface Verdict {
  readonly round: number;
  readonly p0: number;
  readonly p1: number;
}

export interface Ticket {
  readonly id: string;
  readonly verdicts: ReadonlyArray<Verdict>;
}

/** Each review round appends its verdict, so the last entry is the newest. */
export function recordVerdict(ticket: Ticket, verdict: Verdict): Ticket {
  return { ...ticket, verdicts: [...ticket.verdicts, verdict] };
}
`);

export const IPC_BASE = file(`
import { ipcMain } from "electron";
import * as fs from "node:fs/promises";
import * as path from "node:path";

export function registerBoardIpc(boardDir: string): void {
  ipcMain.handle("board:read-tickets", async () =>
    JSON.parse(await fs.readFile(path.join(boardDir, "tickets.json"), "utf8")),
  );
}
`);

export const RECEIPTS_BASE = {
  "package.json": file(`
{
  "name": "@acme/app",
  "private": true,
  "type": "module",
  "scripts": { "test": "vp test run", "typecheck": "tsc --noEmit" },
  "dependencies": { "react": "^19.2.0" },
  "devDependencies": {
    "@testing-library/react": "^16.3.0",
    "@types/react": "^19.2.0",
    "jsdom": "^27.0.0",
    "typescript": "^5.9.0",
    "vite-plus": "^0.4.0"
  }
}
`),
  "tsconfig.json": file(`
{ "compilerOptions": { "strict": true, "jsx": "react-jsx", "module": "Preserve", "noEmit": true } }
`),
  "vite.config.ts": file(`
import { defineConfig } from "vite-plus";

export default defineConfig({ test: { environment: "jsdom" } });
`),
  "src/TicketCard.tsx": file(`
export function TicketCard(props: { readonly title: string }) {
  return <article className="card">{props.title}</article>;
}
`),
};

export const RECEIPTS_HEAD = {
  "src/TicketCard.test.tsx": file(`
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { TicketCard } from "./TicketCard";

it.each(["todo", "reviewing", "merged"])("shows the %s stage", (stage) => {
  render(<TicketCard title="Fix login" stage={stage} />);
  expect(screen.getByText(stage)).toBeTruthy();
});
`),
  "src/TicketCard.tsx": file(`
export function TicketCard(props: { readonly title: string; readonly stage: string }) {
  return (
    <article className="card">
      <span className="badge">{props.stage}</span>
      {props.title}
    </article>
  );
}
`),
};

export const TESTS_TXT = file(`
{{head}}
$ vp test run src/TicketCard.test.tsx
 ✓ src/TicketCard.test.tsx (3 tests) 41ms
 Test Files  1 passed (1)
      Tests  3 passed (3)
exit=0
`);

export const ISSUE_12 = file(`
# isSemver rejects prerelease versions

Publishing 1.4.0-beta.1 failed:

    release: "1.4.0-beta.1" is not a semver version
`);

export const PRINCIPLE_EVIDENCE = {
  "pr-body.md": file(`
## Summary

- Ticket cards show their stage as a badge. The design is \`design.md\`.

## Tests

- \`tests.txt\`: \`vp test run src/TicketCard.test.tsx\`, 3 passed.
`),
  "design.md": file(`
# Stage badge

- The card takes the stage as one string prop, the shape the board already passes.
- The principle-model-the-domain skill chose that: the stage stays one value, not a set of booleans.
- The principle-laziness-protocol skill kept it to one prop and no new component.

Principles read:
- /home/user/.agent-board/pstack-t3/skills/principle-laziness-protocol/SKILL.md
`),
  "tests.txt": TESTS_TXT,
};
