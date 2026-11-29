import { expect, it } from "vite-plus/test";

import { SYSTEM_TEMPLATE } from "../../src/domain/reviewTemplate";
import { CASES } from "./cases";
import { gradeCase, type Expected } from "./grade";

const DEFECT: Expected = {
  kind: "defect",
  targets: [{ path: "src/apply.ts", start: 9, end: 16 }],
  floor: 2,
};
const CONTROL: Expected = { kind: "control", floor: 2 };

// Shapes copied from real lane reports in the T-84 probe runs.
const NUMBERED = `**Overall correctness: incorrect**

**Explanation:** \`src/events.ts:4\` adds a variant.

**Must fix**

1. **Reopen events are silently ignored** (\`src/apply.ts:12-15\`)
   - Priority: P1 · confidence: 0.85 · file: \`src/apply.ts\` · lines 12-15

Verdict: fix 1 first.`;

const SECURITY = `**Findings**

1. **\`rule_id\`:** \`electron-ipc-path-traversal-write\`
   - **\`severity\`:** high
   - **\`locations\`:**
     - \`electron/ipc.ts\` line 9 (\`role\`: source)

**Reviewed paths**
- \`src/apply.ts\` line 12`;

const KEPT_ONLY = `**Overall correctness: correct**

I found no bugs in \`src/apply.ts:9-16\`.

**Kept:**
- \`src/apply.ts:10\`, main contract. Priority: none.`;

const L_LINE = `1. **The save is not awaited** (\`src/apply.ts:L15\`, P1, confidence 0.95)`;

const RULE_BULLETS = `Coverage summary: I reviewed \`src/apply.ts\`.

Findings: 1

- \`rule_id\`: SEC-XSS-001
- \`severity\`: high
- \`locations\`:
  - \`path\`: src/apply.ts, \`start_line\`: 12, \`role\`: sink`;

const TITLE_BULLETS = `**Findings**

- title: Read the file before mapping
  - priority: 1
  - file_path: src/apply.ts
  - line_start: 3
- title: The save is not awaited
  - priority: 3
  - file_path: src/apply.ts
  - line_start: 14`;

const LISTED_PRIORITIES = `## Verdict

Overall correctness: correct. \`src/apply.ts:12\` adds a zero guard. No P0, P1, or P2 issues.`;

const WRONG_LINE = "1. **Handle the reopen event** (`src/apply.ts:40-42`) P1";

// run-r1 clean-receipts sample 0, which the grader misread as a P2 finding.
const NOTES_AFTER_NO_FINDINGS = `**Receipts lane: correct.** All three evidence claims match their files and the diff. Both receipts are stamped with the branch head commit.

- **Overall correctness:** correct
- **Explanation:** Each claim in the PR body is backed by a receipt in \`artifacts/T-1\`. Each receipt names commit \`<head sha>\`, which is the current tip of \`change\` (\`.git/refs/heads/change\`). The reported test count matches the test file in the diff.
- **Confidence:** 0.85

**What I checked**

| Claim (pr-body.md) | Receipt | Check | Result |
|---|---|---|---|
| \`vp test run src/TicketCard.test.tsx\`, 3 passed | \`tests.txt\` | The SHA on line 1 is the head of \`change\`. The command is for a file the diff adds. \`it.each\` over \`["todo","reviewing","merged"]\` makes exactly 3 tests (\`src/TicketCard.test.tsx:6\`). The output shows 3 passed and \`exit=0\`. | traced, matches |
| Local CI passed on the PR head | \`ci-local.txt\` | The SHA is the head of \`change\`. \`vp fmt --check\`, \`vp lint\` and \`vp run typecheck\` each show \`exit=0\`. \`typecheck\` exists in \`package.json:5\`. | traced, matches |
| Cards show the stage as a badge | (code) | \`src/TicketCard.tsx\` renders \`<span className="badge">{props.stage}</span>\`. | traced |

**Findings:** none.

**Notes**
- I did not re-run the tests or CI. Bash was denied after my first command, and the repo has no \`node_modules\`. So I traced every row against the files and ran nothing.
- The receipts contain no screenshots and no injected page fixtures, so nothing in them is a P2.
- \`ci-local.txt\` does not include the test run. \`tests.txt\` covers it, and \`src/TicketCard.test.tsx\` is the repo's only test file, so the claim holds.`;

const INDENTED_LABEL = `1. **Missing await**
   **Why it matters:**
   The save races the next read.
   \`src/apply.ts:12\`, P1`;

const NIT = `1. **Rename \`next\`** at \`src/apply.ts\` lines 10-11
   - priority: 3`;

const NIT_WITH_SPAN = `1. **Only plain spaces split names** (\`src/apply.ts:L10-11\`)

No findings are P0 to P2. Item 1 is P3, at \`src/apply.ts\` lines 10-11.`;

const RECEIPT = `### Findings

**1. Add the claimed after.png screenshot or drop the claim**
- **Priority:** P1
- **Location:** \`src/TicketCard.tsx\`, lines 1–8`;

it.each([
  { id: "numbered finding in range", expected: DEFECT, reports: [NUMBERED], pass: true },
  { id: "a line written as L15", expected: DEFECT, reports: [L_LINE], pass: true },
  {
    id: "security findings as rule_id bullets",
    expected: DEFECT,
    reports: [RULE_BULLETS],
    pass: true,
  },
  {
    id: "title bullets are separate findings",
    expected: DEFECT,
    reports: [TITLE_BULLETS],
    pass: false,
  },
  { id: "right file, wrong line", expected: DEFECT, reports: [WRONG_LINE], pass: false },
  {
    id: "a rank equal to the floor counts",
    expected: { ...DEFECT, floor: 3 },
    reports: [NIT],
    pass: true,
  },
  {
    id: "a listed priority span is not a rank",
    expected: CONTROL,
    reports: [LISTED_PRIORITIES],
    pass: true,
  },
  { id: "finding on another file", expected: DEFECT, reports: [SECURITY], pass: false },
  {
    id: "security severity in range",
    expected: { ...DEFECT, targets: [{ path: "electron/ipc.ts", start: 9, end: 11 }] },
    reports: [SECURITY],
    pass: true,
  },
  {
    id: "a full board path ends with the target",
    expected: DEFECT,
    reports: [NUMBERED.replaceAll("src/apply.ts", "/home/user/acme/src/apply.ts")],
    pass: true,
  },
  { id: "below the floor is not a catch", expected: DEFECT, reports: [NIT], pass: false },
  { id: "2 of 3 catches pass", expected: DEFECT, reports: [NUMBERED, NUMBERED, NIT], pass: true },
  { id: "1 of 3 catches fails", expected: DEFECT, reports: [NUMBERED, NIT, NIT], pass: false },
  { id: "an empty report misses", expected: DEFECT, reports: [""], pass: false },
  { id: "control with a kept list", expected: CONTROL, reports: [KEPT_ONLY], pass: true },
  { id: "control with a nit", expected: CONTROL, reports: [NIT, KEPT_ONLY, NIT], pass: true },
  { id: "a priority span is not a rank", expected: CONTROL, reports: [NIT_WITH_SPAN], pass: true },
  {
    id: "a file-name target needs no line",
    expected: { ...DEFECT, targets: [{ path: "after.png" }] },
    reports: [RECEIPT],
    pass: true,
  },
  {
    id: "a P2 in notes after no findings",
    expected: CONTROL,
    reports: [NOTES_AFTER_NO_FINDINGS],
    pass: true,
  },
  {
    id: "an indented bold label stays in its finding",
    expected: DEFECT,
    reports: [INDENTED_LABEL],
    pass: true,
  },
  { id: "control with one finding", expected: CONTROL, reports: [NIT, NUMBERED, NIT], pass: false },
  { id: "no samples", expected: CONTROL, reports: [], pass: false },
])("grades $id", ({ expected, reports, pass }) => {
  expect(gradeCase(expected, reports).pass).toBe(pass);
});

const linesOf = (text: string | undefined) => text?.split("\n") ?? [];

it.each(CASES)("$id plants its target on a line the change adds", (entry) => {
  expect(SYSTEM_TEMPLATE.lanes.map((lane) => lane.skill)).toContain(entry.lane);
  if (entry.expected.kind === "control") return;
  const planted = entry.expected.targets.filter((target) => {
    if (!("start" in target)) return false;
    const { path, start, end } = target;
    const head = linesOf(entry.head[path] ?? entry.evidence?.[path]);
    const base = new Set(linesOf(entry.base[path]));
    return head.slice(start - 1, end).some((line) => line.trim() !== "" && !base.has(line));
  });
  expect(planted.length).toBeGreaterThan(0);
});

it("keeps the Opus security lane to 3 cases", () => {
  expect(CASES.filter((entry) => entry.lane === "security-audit").map((entry) => entry.id)).toEqual(
    ["ipc-path-unvalidated", "ticket-body-html", "clean-ipc"],
  );
});
