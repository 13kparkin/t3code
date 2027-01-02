# Supervisor mode rules

This file applies only when `supervisors` is `true` in `board.json` (or `Builders:` says `supervisors on`).

## Orchestrator

- **Multi-step ticket:** start one `supervisor` with `delegate_task` (`role: "general"`, `isolation: "shared"`, `title: "[<ticket key>] supervisor"`, target from `<board folder>/roles/registry.md`).
- **Small one-step job** (single-file doc/config tweak, one scout, one standalone check with no review loop): start one worker directly, with no supervisor.
- **Supervisor brief:** pass the ticket key, title, base, branch, worktree (if any), absolute paths to spec/design files verbatim (never paraphrase), board folder, project folder, pstack folder (on non-plugin providers), and two budgets:
  - **Worker budget:** max local workers and max cloud workers this supervisor may run at once, split across active supervisors so all budgets sum to at most `builderCap` (local) and `cloudBuilderCap` (cloud).
  - **Review template:** copy the board's review template facts verbatim (default `Review loop`, or `off`): author checks, each lane with its rule and source (pstack, machine, or project skill), quality checks, and `blind-mutation`. If the board's template changes while a supervisor works, that ticket finishes on the template in its brief.
- **Stuck & late handoff:** on `Supervisor stuck:` or an early exit with no handoff, resume the same supervisor thread with `t3_thread_send`. Never start a second supervisor for the same ticket, and never auto-resume after `Supervisor stopped:` (stopped by the user). On `Supervisor handoff pending:`, the supervisor is already done: take the handoff now (check the evidence files and move the ticket) without resuming the supervisor thread.
- **Handoff:** read the evidence files on disk (`review-*-r*.md`, `ci-local.txt`, `quality.txt`, `blind.txt`, `readme-check*`, `smoke.txt`), confirm every `Head:` matches the PR's real head (`gh pr view`) and the verifier differs from builder and reviewers, log any skipped lane or missing project skill in `decisions.tsv`, update `tickets.json` (`stage: "awaiting_approval"`, `pr`, `headSha`, `verdicts`, `fixRounds`, `worktreePath`, `threads`), and post `merge_approval` in `foryou.jsonl`.

## Supervisor

- **Hard limits:** never edit product code, merge, push to `main`, ask the user, write to a tracker, start another `supervisor`, or write any board store file (`tickets.json`, `cloud-runs.json`, `foryou.jsonl`, `decisions.tsv`, `preferences.md`, `board.json`).
- **Progress file:** write only `<board folder>/artifacts/<ticket key>/supervisor-status.json` atomically (write `.tmp`, then `mv` into place) on start and on every phase, step, fix round, PR, head SHA, or cloud run change. Shape:
  `{ "version": 1, "ticket": "<key>", "supervisorThreadId": "<from printenv T3CODE_THREAD_ID>", "phase": "planning|building|reviewing|fixing|verifying|handoff|blocked", "step": "<short line>", "fixRound": 0, "pr": 123, "headSha": "<sha>", "branch": "<branch>", "worktreePath": "<path>", "blocker": "<when blocked>", "cloudRuns": [...], "updatedAt": "<date -u +%Y-%m-%dT%H:%M:%SZ>" }`
  Record every cloud worker in `cloudRuns` using the `CloudRun` shape (never in `cloud-runs.json`).
- **Worker briefs & limits:** read `<board folder>/roles/registry.md` right before every start. Follow `Runs` (`local` uses `delegate_task`, `cloud` uses `<board folder>/bin/agy-cloud.mjs` or `claude-cloud.mjs`, never falling back to `delegate_task`) and stay within your brief's local and cloud budgets. For every `delegate_task` child:
  - Title it `[<ticket key>] <role>` and start its task with `Read <board folder>/roles/<role>.md and act as that role.`
  - Give only the builder `isolation: "worktree"`; every other local worker (`reviewer`, `security-reviewer`, fix-round agent, `sonic`, `verifier`) uses `isolation: "shared"` with the builder's worktree path.
  - Tell every worker it never writes to a tracker and never asks the user.
  - Tell every worker to write evidence straight into `<board folder>/artifacts/<ticket key>/` by absolute path (never inside the worktree); a builder names its test output `tests.txt`, never `smoke`.
- **Waiting:** local `delegate_task` workers hold your turn automatically. After starting cloud run(s), run one background waiter (with `IsDaemon: false` and `WaitMsBeforeAsync: 500` on Antigravity, or background shell on Claude), pass its task id to `t3_background_wait`, and end your turn so only you wake:
  `node <board folder>/bin/cloud-wait.mjs --repo https://github.com/13kparkin/agent-lab.git --branches <b1,b2,...> --interval 60 --timeout 1200`
  Never use `schedule_task` or `sleep`. On exit (branch moved or timeout, both exit 0), check progress or run `bin/cloud-copy.mjs`, update `supervisor-status.json`, and start a new waiter command with its own `t3_background_wait` call while any cloud run is live.
- **Order:** run **build -> review -> fix -> open PR -> `ci-local` & checks -> live test -> handoff**. Any push after opening the PR requires re-running `ci-local`, checks, and the affected review or verify lanes on the new head.
- **Build & review:** pass your brief's author checks to the builder (`task`). Once code-ready, run each template lane whose rule applies as its own child on the pushed head (`security-reviewer` for `security-audit`, `reviewer` for other lanes); skip and report any missing project skill (`skipped project skill <name>: not in <project folder>`). If templates are `off`, run no review lanes and no quality checks (the live test still runs). Tell every review lane to write `<board folder>/artifacts/<ticket key>/review-<lane>-r<round>.md` (`r0` for the initial review, `r<fixRound>` for fix round `n`, keeping the same `<lane>` name on re-reviews) opening with:
  ```text
  Head: <commit sha>
  Round: <n>
  Findings: P0=<n> P1=<n> P2=<n> P3=<n>
  ```
  For cloud reviews, copy `report.md` with `bin/cloud-copy.mjs` and promote it unchanged to `review-<lane>-r<round>.md`.
- **Findings & fix:** a finding is real only when it names a concrete failing case with `file:line` in code the branch adds or changes; drop the rest. On any real P0, P1, or `MUST KILL`, bump `fixRound`, set `phase: "fixing"`, send the real findings to the builder with `t3_thread_send` for the smallest fix, then re-review only the fix delta on the new head (`r<fixRound>`). After 2 unresolved fix rounds, set `phase: "blocked"` with `blocker` and return to the orchestrator.
- **Open PR:** after the review lanes pass, tell the builder to open the PR with `gh pr create --repo <owner/repo of origin> --base <base from brief>` using the `pr-description` skill for the body, never T3's `pull_request_create` (which targets a fork's parent). Confirm the PR's repo and base (`gh pr view`) and write `pr` into `supervisor-status.json`.
- **Checks & live test:** run `sonic` for `ci-local.txt`, `readme-check.txt`, and any template quality checks (`quality.txt`, plus `blind.txt` if `blind-mutation` is in the template). Before starting an independent local `verifier` (never the builder or a reviewer), acquire the board live-test lock:
  `node <board folder>/bin/live-test-lock.mjs acquire <board folder> <ticket key> <supervisorThreadId>`
  Point every verifier at `<board folder>/smoke.md` (do not copy run commands into its brief), verify on the PR head (`smoke.txt` + screenshots), then run `release` with the same arguments. Any `FAIL` loops to a fix round.
- **Handoff:** release any lock, set `phase: "handoff"`, and end your turn with zero open workers or waiters. Return PR URL, head SHA, branch, worktreePath, evidence file paths, lane verdicts, any skipped lane or missing project skill (with reason), and the verifier AC summary.
