# board-lanes

Runs the board's reviewer lanes on small diffs with one planted defect each, and on clean diffs. It checks that each lane catches the defect and stays quiet on the clean diff.

Each sample is one `claude -p` run through your local Claude login, in a throwaway repo with `main` at the base and `change` at the head. The lane starts the way the board starts it:

- The role is `security-reviewer` for the `security-audit` lane and `reviewer` for every other lane, as the brief says. Its model and effort come from `ROLE_SPECS`: Sonnet 5.5 at medium, and Opus 5.5 at high for security.
- The task starts with `Read <board>/roles/<role>.md and act as that role.` The role file is copied from `roles/` as shipped.
- The task names the lane from `SYSTEM_TEMPLATE`. The model loads the skill with the Skill tool from your installed skills, so the eval tests the skill text the board would load. `receipts` is a check, so its task carries the template's own words for it.
- The ticket's evidence folder holds the pull request body and the evidence files, when a case has them.

A lane run differs from a real board lane, so its report wording can differ from a live lane's:

- It has no T3 system prompt, no MCP tools, and no issue tracker, so the task skips `read_issue`.
- Hooks are off, because a hook that rewrites `git` commands breaks the run's permission rules. So the lane also gets no SessionStart context, such as the user's global rules.
- The throwaway repo has no `AGENTS.md`, so the lane does not see this repo's testing rules.
- It runs with `--permission-mode dontAsk`. Bash runs `git diff`, `git log`, `git show`, and `git status`, plus whatever the CLI treats as read-only, such as `cat`, `ls`, and `git grep`. Deny rules block git's `--output`, `--no-index`, `--ext-diff`, `-c`, and `config`, which write files, run commands, or read outside the repo. On CLI 2.1.330, reads outside the throwaway folder were denied, except `Read` under `~/.claude/skills`.
- The child gets only `PATH`, `HOME`, `USER`, `LANG`, `CLAUDE_CONFIG_DIR`, and `XDG_CONFIG_HOME`, the ones that are set, so a lane that prints its environment has no secrets to print.

## Grading

`grade.ts` reads the lane's plain-text report, as the orchestrator does. A finding is a block that opens with a numbered item, a heading, or a `rule_id` or `title` bullet, and names a file, a line, and a priority (`P2`, `priority: 2`) or a security severity (`severity: medium`). A block with no rank, such as a kept list or a coverage summary, is not a finding. Any other bold line at column 0, such as `**Notes**` or `**Kept:**`, ends the finding before it and opens prose that never counts. An indented bold label, such as `   **Why it matters:**`, stays inside its finding.

- A defect sample passes when a finding at or above the case's `floor` names a target file and a line range that overlaps the target. A path that ends with the target path counts. A target with no lines matches on the file name alone. The receipts lane needs one, because the role pins every location to a diff line, so a missing screenshot shows up only as its name.
- Every case sets `floor` 2, except the `test-evidence-review` cases at 3. That lane rates a test to delete as P3, and the board still sends a P3 finding to the builder.
- A control sample passes when no finding reaches the `floor`. Nits below it are fine.
- A defect case passes at 2 of 3 samples. A control passes only at 3 of 3.

The grader reads every line range in a block, so a block that names the target file and a nearby line of another file can count as a catch.

## Run

```sh
cd apps/board
node evals/board-lanes/run.ts --out /tmp/board-lanes/baseline
node evals/board-lanes/run.ts --out /tmp/board-lanes/one --case missing-await --samples 1
node evals/board-lanes/run.ts --out /tmp/board-lanes/weak --case silent-drop --role-file /tmp/reviewer-weak.md
```

- `vp run eval:board-lanes -- --out <dir>` runs the same script.
- Flags: `--out <dir>` (required), `--case <id>` (repeatable), `--samples <n>` (default 3), `--concurrency <n>` (default 4), and `--role-file <file>` to run a changed role file in place of the shipped one. With `--role-file`, every selected case must use the same role.
- A run writes each sample's stream as `<case>.<n>.jsonl`, plus `reports.json` and `summary.md` with the pass counts, the skills each sample loaded, and the cost the CLI reports.
- CI never runs it. `vp test run` runs only `run.test.ts`, which tests the grader and checks that each target sits on a line the change adds, for free.
- Cost, as the CLI reports it: about $0.10 a Sonnet sample and $0.26 an Opus sample. A full run of 45 samples cost $5.71 and 3.9M tokens, mostly cache reads. Run only the lane whose role or skill changed, and one full run before a release or a pstack bump.

## Add a case

Add a row to `cases.ts` with an `id`, a `source`, the `lane`, a commit `title`, the `base` and `head` file texts, optional `evidence` files, and `expected`. A defect lists `targets` as 1-based line ranges in the head file or an evidence file. Use `{{base}}` and `{{head}}` in evidence for the commit SHAs. Put a file text that two cases share in `fixtures.ts`.

The case must fail when the text it guards is removed. Prove it once with `--role-file` or a changed skill, and keep the output in the ticket's evidence. The Opus security lane stays at 3 cases.
