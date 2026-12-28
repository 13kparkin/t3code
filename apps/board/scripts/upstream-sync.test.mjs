import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeURL from "node:url";

import {
  conflictsOf,
  fixKind,
  mirrorChanges,
  parseLog,
  renderReport,
  resolution,
  resolutionNotes,
  upstreamViolations,
} from "./upstream-sync.mjs";

const board = NodeURL.fileURLToPath(new URL("..", import.meta.url));
const mirrors = JSON.parse(
  NodeFS.readFileSync(new URL("upstream-mirrors.json", import.meta.url), "utf8"),
);

const commit = (subject, ...paths) => ({
  sha: "a".repeat(40),
  subject,
  files: paths.map((path) => ({ status: "M", path })),
});

NodeTest.test("a fix's kind comes from its scope, its paths or its subject, in table order", () => {
  const cases = [
    ["fix(codex): resume a stalled turn", [], "provider"],
    ["fix(web,antigravity): show the quota", [], "provider"],
    [
      "fix(server): keep the session",
      ["apps/server/src/provider/Drivers/ClaudeDriver.ts"],
      "provider",
    ],
    [
      "perf(server): batch events",
      ["apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts"],
      "provider",
    ],
    ["fix(web): Claude usage no longer flickers", [], "provider"],
    ["fix(web): the model picker keeps its search", [], "model"],
    ["fix(server): t3 serve honors --port", ["apps/server/src/cli/serve.ts"], "cli"],
    ["fix(cli): print the pairing URL", [], "cli"],
    ["fix(web): the CLI install hint links the docs", [], "cli"],
    ["fix(web): the sidebar scrolls", ["apps/web/src/Sidebar.tsx"], undefined],
    ["fix(web): the terminal cursor keeps its column", [], undefined],
    ["feat(codex): add plan mode", ["apps/server/src/provider/x.ts"], undefined],
    ["Merge branch main", [], undefined],
  ];
  for (const [subject, paths, kind] of cases) {
    NodeAssert.equal(fixKind(commit(subject, ...paths)), kind, subject);
  }
});

NodeTest.test("mirror changes list each touched T3 source, renames and folders included", () => {
  const log = [
    "\x1e1111111111111111111111111111111111111111\x1ffix(web): copy button keeps focus",
    "M\tapps/web/src/components/chat/MessageCopyButton.tsx",
    "M\tapps/web/src/Other.tsx",
    "\x1e2222222222222222222222222222222222222222\x1frefactor(web): move the diff file list",
    "R087\tapps/web/src/components/diffs/List.tsx\tapps/web/src/components/diffs/FileList.tsx",
    "\x1e3333333333333333333333333333333333333333\x1frefactor(web): drop the old card",
    "D\tapps/web/src/components/settings/ProviderInstanceCard.tsx",
    "",
  ].join("\n");
  const commits = parseLog(log);
  NodeAssert.deepEqual(commits[1].files, [
    {
      status: "R",
      path: "apps/web/src/components/diffs/FileList.tsx",
      from: "apps/web/src/components/diffs/List.tsx",
    },
  ]);
  const changes = mirrorChanges(
    [
      {
        board: ["src/chat/CopyButton.tsx"],
        t3: ["apps/web/src/components/chat/MessageCopyButton.tsx"],
      },
      { board: ["src/changes/DiffView.tsx"], t3: ["apps/web/src/components/diffs/"] },
      {
        board: ["src/settings/UpdatesPage.tsx"],
        t3: ["apps/web/src/components/settings/ProviderInstanceCard.tsx"],
      },
      { board: ["src/ui/ContextMenu.tsx"], t3: ["apps/web/src/contextMenuFallback.ts"] },
    ],
    commits,
  );
  NodeAssert.deepEqual(
    changes.map(({ board: files, sources }) => [
      files[0],
      sources.map(({ source, changes: list }) => [
        source,
        list.map((change) => `${change.status} ${change.path}`),
      ]),
    ]),
    [
      [
        "src/chat/CopyButton.tsx",
        [
          [
            "apps/web/src/components/chat/MessageCopyButton.tsx",
            ["M apps/web/src/components/chat/MessageCopyButton.tsx"],
          ],
        ],
      ],
      [
        "src/changes/DiffView.tsx",
        [["apps/web/src/components/diffs/", ["R apps/web/src/components/diffs/FileList.tsx"]]],
      ],
      [
        "src/settings/UpdatesPage.tsx",
        [
          [
            "apps/web/src/components/settings/ProviderInstanceCard.tsx",
            ["D apps/web/src/components/settings/ProviderInstanceCard.tsx"],
          ],
        ],
      ],
    ],
  );
});

NodeTest.test(
  "a conflict's resolution compares the merged blob with each parent and reads its note",
  () => {
    NodeAssert.equal(resolution({ merged: "u", board: "b", upstream: "u" }), "upstream");
    NodeAssert.equal(resolution({ merged: "b", board: "b", upstream: "u" }), "board");
    NodeAssert.equal(resolution({ merged: "m", board: "b", upstream: "u" }), "combined");
    NodeAssert.equal(resolution({ merged: undefined, board: "b", upstream: "u" }), "deleted");
    const message = "Merge upstream/main\n\nAGENTS.md: took upstream's section\nNo note here\n";
    NodeAssert.deepEqual([...resolutionNotes(message)], [["AGENTS.md", "took upstream's section"]]);
  },
);

NodeTest.test("the dependency baseline keeps upstream's violations and drops the board's", () => {
  const cycle = (from, to) => ({ type: "cycle", from, to, cycle: [{ name: to }, { name: from }] });
  const upstream = cycle("apps/web/src/a.ts", "apps/web/src/b.ts");
  const board = cycle("apps/board/src/a.ts", "apps/board/src/b.ts");
  NodeAssert.deepEqual(upstreamViolations([upstream, board]), [upstream]);
});

NodeTest.test(
  "the report lists conflicts, checks, fixes by kind and copied files to review",
  () => {
    const sha = (digit) => digit.repeat(40);
    const text = renderReport({
      date: "2026-11-29",
      branch: "t3/upstream-sync",
      head: sha("4"),
      merge: sha("7"),
      board: sha("1"),
      upstream: sha("2"),
      base: sha("3"),
      commits: [
        { sha: sha("5"), subject: "fix(codex): resume a stalled turn", files: [] },
        {
          sha: sha("6"),
          subject: "fix(web): copy button keeps focus",
          files: [{ status: "M", path: "apps/web/x.ts" }],
        },
      ],
      conflicts: [
        {
          path: "AGENTS.md",
          conflicted: true,
          resolution: "combined",
          note: "kept the smoke-test line",
        },
        { path: "package.json", conflicted: false, resolution: "combined", note: "pinned" },
      ],
      checks: [{ name: "typecheck", code: 0 }],
      mirrors: [{ board: ["src/x.ts"], t3: ["apps/web/x.ts"] }],
    });
    NodeAssert.equal(
      text,
      `# Upstream sync 2026-11-29

- Branch \`t3/upstream-sync\` at \`4444444444\`.
- Sync merge \`7777777777\`, board parent \`1111111111\`, upstream parent \`2222222222\`, merge base \`3333333333\`.
- 2 upstream commits merged.
- 1 provider fixes.
- 0 model fixes.
- 0 cli fixes.
- 1 copied board areas whose T3 source changed.
- 1 conflicts, 1 hand fixes. 0 failed checks.

## Conflicts and hand fixes

\`pnpm-lock.yaml\` is always upstream's, regenerated by \`vp install\` for the board's packages.

| Path | Kind | Resolution | How |
| --- | --- | --- | --- |
| \`AGENTS.md\` | conflict | combined both | kept the smoke-test line |
| \`package.json\` | hand fix | combined both | pinned |

## Checks

| Check | Exit |
| --- | --- |
| typecheck | 0 |

## Provider fixes

- fix(codex): resume a stalled turn (\`5555555555\`)

## Model fixes

None.

## Cli fixes

None.

## Copied board files to review

### \`apps/board/src/x.ts\`

- \`apps/web/x.ts\`
  - changed: fix(web): copy button keeps focus (\`6666666666\`)
`,
    );
  },
);

NodeTest.test(
  "the mirror list names existing board files and every file that says Copied from",
  () => {
    const listed = mirrors.flatMap((mirror) => mirror.board);
    for (const file of listed)
      NodeAssert.ok(NodeFS.existsSync(NodePath.join(board, file)), `${file} exists`);
    const marked = NodeChildProcess.execFileSync(
      "git",
      ["grep", "-l", "Copied from", "--", "src", "electron"],
      {
        cwd: board,
        encoding: "utf8",
      },
    )
      .split("\n")
      .filter(Boolean);
    for (const file of marked)
      NodeAssert.ok(listed.includes(file), `${file} is in upstream-mirrors.json`);
  },
);

NodeTest.test("the mirror list names existing T3 source paths", () => {
  const root = NodePath.resolve(board, "../..");
  for (const source of mirrors.flatMap((mirror) => mirror.t3)) {
    NodeAssert.ok(NodeFS.existsSync(NodePath.join(root, source)), `${source} exists`);
  }
});

NodeTest.test(
  "the conflicts list a conflicted path and a clean path fixed by hand, each with its note",
  () => {
    const repo = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-"));
    const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
    const git = (...args) =>
      NodeChildProcess.execFileSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args],
        { cwd: repo, env, encoding: "utf8" },
      ).trim();
    const write = (path, text) => NodeFS.writeFileSync(NodePath.join(repo, path), text);
    const commitAll = (message) => {
      git("add", "-A");
      git("commit", "-q", "-m", message);
      return git("rev-parse", "HEAD");
    };
    const cwd = process.cwd();
    try {
      git("init", "-q", "-b", "main");
      write("AGENTS.md", "base\n");
      write("package.json", "{}\n");
      commitAll("base");
      git("switch", "-q", "-c", "upstream");
      write("AGENTS.md", "upstream\n");
      const upstream = commitAll("upstream");
      git("switch", "-q", "main");
      write("AGENTS.md", "board\n");
      const board = commitAll("board");
      NodeChildProcess.spawnSync("git", ["merge", "-q", "--no-commit", "upstream"], { cwd: repo });
      write("AGENTS.md", "both\n");
      write("package.json", '{ "fixed": true }\n');
      const merge = commitAll(
        "Merge upstream\n\nAGENTS.md: kept both lines\npackage.json: pinned the fixed tarball\nNote: unrelated",
      );
      process.chdir(repo);
      NodeAssert.deepEqual(conflictsOf({ merge, board, upstream }), [
        { path: "AGENTS.md", conflicted: true, resolution: "combined", note: "kept both lines" },
        {
          path: "package.json",
          conflicted: false,
          resolution: "combined",
          note: "pinned the fixed tarball",
        },
      ]);
    } finally {
      process.chdir(cwd);
      NodeFS.rmSync(repo, { recursive: true, force: true });
    }
  },
);
