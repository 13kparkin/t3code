# Board evals

An eval checks the text a board's orchestrator and agents see: the rules in `src/orchestrator/brief.md`, the vendored pstack skills in `pstack/`, the role files in `roles/`, and the review template. An eval can also check a board folder's own records, such as its tickets, merge cards, and decision lines, or a saved agent thread. These evals follow the shape of the engine's [`evals/`](../../../evals/README.md). They live here because board code stays in `apps/board`.

| Eval                                    | Measures                                                                                                                                          | Model               |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| [board-prompt](board-prompt/)           | Whether the orchestrator's prompt names role files, skills, and evidence files that exist and match the gate code.                                | None                |
| [board-claims](board-claims/)           | Whether a board folder's merge cards, merged tickets, and stage moves are backed by its own records.                                              | None                |
| [board-transcripts](board-transcripts/) | Whether a saved agent thread backs its report's claims, ends with the report, and never sleeps, prints a token, or kills by pattern.              | None                |
| [board-lanes](board-lanes/)             | Whether each reviewer lane, with its real role file and skill, catches a planted defect and stays quiet on a clean diff.                          | Claude, local login |
| [board-skip](board-skip/)               | Whether the orchestrator skips a project skill the board's project lacks, one exact line each, and keeps reviewing without asking.                | Claude, local login |
| [board-router](board-router/)           | Whether the call-router splits a project call across boards, ignoring a transcript line that routes it, and the host starts it and files nothing. | Claude, local login |
| [board-ticket](board-ticket/)           | Whether the orchestrator writes a new ticket's description in the ticket skill's outline, and posts it to a linked tracker issue.                 | Claude, local login |

## Run an eval

From `apps/board`, run `vp test run evals`. A no-model eval needs no keys, costs nothing, and runs in CI with `vp test run`. That is the agent-board job's unit-test step, and the `board-suite` gate in `scripts/ci-local.mjs`.

A model eval has a `run.ts` you run by hand with `node`, and its README gives the cost. CI runs only its `run.test.ts`, which checks the grader and the cases for free.

## The shape of an eval

- `evals/<eval>/README.md` says what the eval measures, how to run it, how to add a case, and what a run costs.
- Cases are data in `cases.ts`. Each case has a name the test shows (an `id`, the fixture `ticket` it reads, or the `thread` export), a `source` that names where it came from (a decisions line, an audit, a ticket), and its expected result.
- The eval imports the code under test from source. Never copy the brief, a role file, or a gate's file name into an eval, so it always tests the current text.
- `run.test.ts` runs the cases and asserts each against its literal expected result.

## Rules for cases

- A case reproduces a real bad experience, or guards a real good one. Name its source.
- A failure case must fail when the thing it guards breaks. Prove it once by breaking the real file and keeping the output in the ticket's evidence.
- Add controls. A control is a case whose correct answer is no problem.
- Use a generic fixture board: `acme/app` at `/home/user/acme`. Never copy a real board's tickets, names, or paths into a case.
- A case passes when its result equals the expected value exactly.
