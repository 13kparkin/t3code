# board-ticket

Runs an orchestrator session that gets a `New ticket request:` on a board whose ticket skill is a project skill, and checks what the turn writes. It fails when the new ticket has no `description`, when the description skips a section of the skill's outline, or when the turn posts a `tracker_write` item for a board-only ticket, or none for a linked one.

Each sample is one `claude -p` run through your local Claude login, set up the way [board-skip](../board-skip/README.md) sets up its runs, with the helpers in `../shared/turn.ts`. The project holds the `acme-ticket` skill in `.claude/skills/`, `board.json` names it as `ticketSkill` (from the second turn in `picked-after-launch`), and its outline (`## Context`, `## Done when`, `## Not doing`) is one no model writes by habit.

## Grading

`grade.ts` reads `tickets.json` and `foryou.jsonl` after the turn.

- `board-only` passes a sample when the first ticket's `description` holds every heading and the turn posts no `tracker_write` item. The second half is the control.
- `tracker-linked` also needs one `tracker_write` `comment` on issue 12 whose `write.body` holds every heading.
- `picked-after-launch` grades like `board-only`, but runs two turns, as a live board does. The first sends the launch facts while `board.json` has no `ticketSkill`. Then the eval writes `acme-ticket` into `board.json`, as the app does when the user picks it, and the second turn sends the request.
- A case fails when half or more of its samples fail.

## Run

```sh
cd apps/board
node evals/board-ticket/run.ts --out /tmp/board-ticket/one --case board-only --samples 1
node evals/board-ticket/run.ts --out /tmp/board-ticket/full
```

- `vp run eval:board-ticket --out <dir>` runs the same script.
- Flags: `--out <dir>` (required), `--case <id>` (repeatable), `--samples <n>` (default 10), `--model <slug>` (default `claude-haiku-5-5`), and `--effort <level>` (default `low`).
- A run writes each sample's stream as `<case>.<n>.jsonl`, the files it graded as `<case>.<n>.outcome.json`, and `summary.md`.
- CI never runs it. `vp test run` runs only `run.test.ts`, which tests the grader and renders the prompt, for free.
- Cost, as the CLI reports it: about $0.10 for 15 Haiku samples.

## Add a case

Add a row to `cases.ts` with an `id`, a `source`, the `request` message, and `expected`. Prove it once against the brief text it guards, and keep both outputs in the ticket's evidence.
