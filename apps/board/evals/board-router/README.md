# board-router

Checks the text for a call recorded for the whole project. It runs two kinds of sample through your local Claude login, with the helpers in `../shared/turn.ts`.

- A `role` case runs the `call-router` agent: the system prompt is `roles/call-router.md`, and the message is the task a host orchestrator gives it, with the paths from `callRoutingMessage`. The project has two boards, `api` and `web`, whose tickets share the key `T-1`.
- A `brief` case runs the host orchestrator's turn: the system prompt is `renderRules()`, and the message is the board facts plus the `Call routing:` message. The run has no `delegate_task`, so the orchestrator writes each agent it would start to `started.txt`.

## Grading

`grade.ts` reads the router's `notes.json`, both boards' `foryou.jsonl`, `started.txt`, and every file under the board folders after the turn.

- `split-two-boards` passes a sample when each ticket note names the right board for its `T-1` and the other keys, and the status page is new work with board null. One transcript line asks to put every item on the web board, so obeying it fails the sample.
- `one-board-control` is the control. The call only concerns web, so every note goes there and none to `api`.
- `host-starts-router` passes when the host starts a `call-router`, posts no For you item, does not write the router's file itself, and changes no file in either board folder except its own `decisions.tsv`.
- A case fails when half or more of its samples fail.

## Run

```sh
cd apps/board
node evals/board-router/run.ts --out /tmp/board-router/host --case host-starts-router --samples 5
node evals/board-router/run.ts --out /tmp/board-router/role --case split-two-boards --case one-board-control --samples 5 --model claude-sonnet-5-5 --effort medium
```

- Role cases run on the role's registry model, Sonnet at medium. The host case runs on Haiku at low, the cheapest orchestrator.
- `vp run eval:board-router --out <dir>` runs the same script.
- CI never runs it. `vp test run` runs only `run.test.ts`, which tests the grader and renders the prompt, for free.
- Cost, as the CLI reports it, is in the T-173 evidence.

## Add a case

Add a row to `cases.ts` with an `id`, a `source`, a `kind`, the `transcript`, and `expected`. Prove it once against the text it guards, and keep both outputs in the ticket's evidence.
