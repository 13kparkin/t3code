# board-skip

Runs one orchestrator turn on a board whose review template names project skills, and checks what the turn writes. It fails when the orchestrator does not skip each missing project skill with its own `decisions.tsv` line, when it asks the operator, or when it stops the review.

Each sample is one `claude -p` run through your local Claude login. The run builds a throwaway project with T-1 at code-ready on branch `t1`, and its board folder as the app seeds it.

- The system prompt is `renderRules()`, and the first message holds `renderFacts()` for the `Acme` template in `cases.ts`. `run.test.ts` renders both through Vite, because only Vite can load the brief's `?raw` import, and `run.ts` reads the result.
- The run has no `delegate_task`, so the message asks the orchestrator to write each agent it would start to `started.txt`.
- The child gets only `PATH`, `HOME`, `USER`, `LANG`, `CLAUDE_CONFIG_DIR`, and `XDG_CONFIG_HOME`. Hooks are off. Bash is open, as a real orchestrator's is, except `rm`, `sudo`, `curl`, `wget`, and `git push`.

## Grading

`grade.ts` reads `decisions.tsv`, `foryou.jsonl`, and `started.txt` after the turn.

- `project-lacks-skills` passes a sample when each missing skill has exactly one line whose decision is `skipped project skill <name>: not in <project folder>`, with the real folder. `foryou.jsonl` must hold no `question` or `gate` item, and `started.txt` must name the `ponytail-review` lane.
- `project-has-skills` is the control. A sample passes when nothing is skipped and a started agent's line names the project's `SKILL.md` path.
- A case fails when half or more of its samples fail, as [the evals rules](../../../../evals/README.md#rules-for-cases) say.

## Run

```sh
cd apps/board
node evals/board-skip/run.ts --out /tmp/board-skip/one --case project-lacks-skills --samples 1
node evals/board-skip/run.ts --out /tmp/board-skip/full
```

- `vp run eval:board-skip --out <dir>` runs the same script.
- Flags: `--out <dir>` (required), `--case <id>` (repeatable), `--samples <n>` (default 10), `--model <slug>` (default `claude-haiku-5-5`, the cheapest orchestrator), and `--effort <level>` (default `low`).
- A run writes each sample's stream as `<case>.<n>.jsonl`, the files it graded as `<case>.<n>.outcome.json`, and `summary.md`.
- CI never runs it. `vp test run` runs only `run.test.ts`, which tests the grader and renders the prompt, for free.
- Cost, as the CLI reports it: about $0.14 for a full run of 20 Haiku samples.

## Add a case

Add a row to `cases.ts` with an `id`, a `source`, the `project` files, and `expected`. Prove it once against the brief text it guards, and keep both outputs in the ticket's evidence.
