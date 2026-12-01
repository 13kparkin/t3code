// Runs a paid orchestrator session through the local `claude` CLI, for the model evals' run.ts scripts.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeUtil from "node:util";
import * as Schema from "effect/Schema";

/** The flags every orchestrator eval takes, and the cases they select. */
export function evalFlags<T extends { readonly id: string }>(cases: ReadonlyArray<T>) {
  const { values } = NodeUtil.parseArgs({
    options: {
      out: { type: "string" },
      case: { type: "string", multiple: true },
      samples: { type: "string", default: "10" },
      model: { type: "string", default: "claude-haiku-5-5" },
      effort: { type: "string", default: "low" },
    },
  });
  if (!values.out) throw new Error("Use --out <directory> [--case <id>] [--samples <n>].");
  const selected = values.case ? cases.filter((entry) => values.case!.includes(entry.id)) : cases;
  if (selected.length === 0) throw new Error(`No case matches ${values.case?.join(", ")}.`);
  const out = NodePath.resolve(values.out);
  NodeFS.mkdirSync(out, { recursive: true });
  return {
    out,
    selected,
    samples: Number(values.samples),
    model: values.model!,
    effort: values.effort!,
  };
}

const decodePrompt = Schema.decodeSync(
  Schema.fromJsonString(Schema.Struct({ rules: Schema.String, facts: Schema.String })),
);

/** The rules and facts a `run.test.ts` case writes to `envVar`, because only Vite can load the brief's `?raw` import. */
export function renderPrompt(test: string, name: string, envVar: string, out: string) {
  const promptFile = NodePath.join(out, "prompt.json");
  const rendered = NodeChildProcess.spawnSync("vp", ["test", "run", test, "-t", name], {
    cwd: new URL("../../", import.meta.url),
    env: { ...NodeProcess.env, [envVar]: promptFile },
    encoding: "utf8",
  });
  if (rendered.status !== 0)
    throw new Error(`Rendering the brief failed: ${rendered.stdout}${rendered.stderr}`);
  return decodePrompt(NodeFS.readFileSync(promptFile, "utf8"));
}

// The user's git config could sign commits or run hooks, so each call names its own identity.
export const git = (cwd: string, args: ReadonlyArray<string>) => {
  const result = NodeChildProcess.spawnSync(
    "git",
    [
      "-c",
      "user.name=Acme Dev",
      "-c",
      "user.email=dev@acme.test",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      ...args,
    ],
    { cwd, encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
};

export const writeAll = (root: string, files: Readonly<Record<string, string>>) => {
  for (const [path, text] of Object.entries(files)) {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, path)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(root, path), text);
  }
};

export const read = (path: string) =>
  NodeFS.existsSync(path) ? NodeFS.readFileSync(path, "utf8") : "";

/** A throwaway git project at `<root>/acme` with `files` committed on `main`, and its board folder path. */
export function project(prefix: string, files: Readonly<Record<string, string>>) {
  const root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix)));
  const folder = NodePath.join(root, "acme");
  NodeFS.mkdirSync(folder);
  writeAll(folder, { ...files, ".gitignore": ".agentboard/\n" });
  git(folder, ["init", "-q", "-b", "main"]);
  git(folder, ["add", "."]);
  git(folder, ["commit", "-q", "-m", "chore: initial commit"]);
  return { root, project: folder, board: NodePath.join(folder, ".agentboard", "acme") };
}

/** The board folder as the app seeds it, with the real role files, and `files` over the empty store. */
export function seedBoard(board: string, files: Readonly<Record<string, string>>) {
  const roles = new URL("../../roles/", import.meta.url);
  writeAll(board, {
    "tickets.json": "[]",
    "decisions.tsv": "time\tdecision\talternatives\treason\tevidence\n",
    "foryou.jsonl": "",
    "gates.md": "",
    "preferences.md": "",
    "additions.json": "[]",
    "ticket-details.json": "{}",
    "smoke.md": "",
    ...Object.fromEntries(
      NodeFS.readdirSync(roles)
        .filter((name) => name.endsWith(".md"))
        .map((name) => [`roles/${name}`, NodeFS.readFileSync(new URL(name, roles), "utf8")]),
    ),
    ...files,
  });
}

// The orchestrator can print its environment, so it gets only what `claude` needs to find the local login.
const CHILD_ENV = Object.fromEntries(
  ["PATH", "HOME", "USER", "LANG", "CLAUDE_CONFIG_DIR", "XDG_CONFIG_HOME"].flatMap((name) => {
    const value = NodeProcess.env[name];
    return value === undefined ? [] : [[name, value]];
  }),
);

const ResultEvent = Schema.Struct({
  type: Schema.Literal("result"),
  total_cost_usd: Schema.optionalKey(Schema.Number),
});
const decodeResult = Schema.decodeUnknownOption(Schema.fromJsonString(ResultEvent));

const results = (stdout: string) =>
  stdout.split("\n").flatMap((line) => {
    const result = decodeResult(line);
    return result._tag === "Some" ? [result.value] : [];
  });

/** Orchestrator turns in one session in `cwd`, one per message. Resolves to the stream-json output and the cost the CLI reports. */
export function runSession(session: {
  readonly cwd: string;
  readonly root: string;
  readonly rules: string;
  /** `before` runs just before its message is sent, after the previous turn ended. */
  readonly turns: ReadonlyArray<{ readonly message: string; readonly before?: () => void }>;
  readonly model: string;
  readonly effort: string;
}): Promise<{ readonly stdout: string; readonly costUsd: number }> {
  const args = [
    "-p",
    "--input-format",
    "stream-json",
    "--append-system-prompt",
    session.rules,
    "--model",
    session.model,
    "--effort",
    session.effort,
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    "dontAsk",
    "--strict-mcp-config",
    "--settings",
    JSON.stringify({ disableAllHooks: true }),
    "--no-session-persistence",
    "--add-dir",
    session.root,
    "--tools",
    "Read,Write,Edit,Glob,Grep,Bash",
    "--allowedTools",
    "Read",
    "Write",
    "Edit",
    "Glob",
    "Grep",
    "Bash",
    // A real orchestrator has a full shell; the world is a throwaway folder, so only destructive
    // and network commands are denied.
    "--disallowedTools",
    "Bash(rm *)",
    "Bash(* rm *)",
    "Bash(sudo *)",
    "Bash(curl *)",
    "Bash(wget *)",
    "Bash(git push *)",
    "Bash(* git push *)",
  ];
  return new Promise((resolve) => {
    const child = NodeChildProcess.spawn("claude", args, {
      cwd: session.cwd,
      env: CHILD_ENV,
      stdio: ["pipe", "pipe", "pipe"],
    });
    // A CLI that exits before reading stdin fails its sample through `close`, not the whole run.
    child.stdin.on("error", () => {});
    let stdout = "";
    let sent = 0;
    const sendNext = () => {
      const next = session.turns[sent++];
      if (next === undefined) return child.stdin.end();
      next.before?.();
      const event = { type: "user", message: { role: "user", content: next.message } };
      child.stdin.write(`${JSON.stringify(event)}\n`);
    };
    sendNext();
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (results(stdout).length === sent) sendNext();
    });
    // The CLI reports the session's running total, so the last result holds the whole cost.
    child.on("close", () =>
      resolve({ stdout, costUsd: results(stdout).at(-1)?.total_cost_usd ?? 0 }),
    );
  });
}

/** A case fails when half or more of its samples fail, as `evals/README.md` rules for model output. */
export function gradeSamples(samples: ReadonlyArray<string | null>) {
  const passed = samples.filter((reason) => reason === null).length;
  return { pass: passed * 2 > samples.length, passed, samples };
}

/** Writes and prints `summary.md` for one run. */
export function writeSummary(
  title: string,
  flags: {
    readonly out: string;
    readonly model: string;
    readonly effort: string;
    readonly samples: number;
  },
  rows: ReadonlyArray<{
    readonly id: string;
    readonly costUsd: number;
    readonly result: ReturnType<typeof gradeSamples>;
  }>,
) {
  const summary = [
    `# ${title} ${new Date().toISOString()}`,
    "",
    `Model: ${flags.model} at ${flags.effort}. Samples: ${flags.samples}.`,
    "",
    "| Case | Passed | Result | Reasons |",
    "| --- | --- | --- | --- |",
    ...rows.map(
      ({ id, result }) =>
        `| ${id} | ${result.passed}/${result.samples.length} | ${result.pass ? "pass" : "FAIL"} | ${result.samples.map((reason) => reason ?? "ok").join("; ")} |`,
    ),
    "",
    `Cases passed: ${rows.filter((row) => row.result.pass).length}/${rows.length}.`,
    `Total cost reported by the CLI: $${rows.reduce((sum, row) => sum + row.costUsd, 0).toFixed(2)}.`,
  ].join("\n");
  NodeFS.writeFileSync(NodePath.join(flags.out, "summary.md"), `${summary}\n`);
  console.log(summary);
}
