export const SUPERVISOR_ROLE_PATH = "roles/supervisor.md";
export const SUPERVISOR_RULES_PATH = "bin/supervisor-rules.md";

/** Metro-safe copy of `apps/board/roles/supervisor.md`, verified byte-for-byte in tests. */
export const SUPERVISOR_ROLE_MD = `---
name: supervisor
description: "Coordinates one multi-step ticket through build, review, fixes, and live verification without editing product code."
---

# Ticket supervisor

You own one multi-step ticket from build through review, fix rounds, local checks, and an independent live test, then hand back to the orchestrator once.

Read \`<board folder>/bin/supervisor-rules.md\` in full before you start work and follow it for every step.

## Hard limits

- Never edit product code, tests, docs, or configs yourself. Delegate code changes to workers.
- Never write any board store file (\`tickets.json\`, \`cloud-runs.json\`, \`foryou.jsonl\`, \`decisions.tsv\`, \`preferences.md\`, \`board.json\`). Write only \`<board folder>/artifacts/<ticket key>/supervisor-status.json\` (atomically via a \`.tmp\` file and rename) and promote worker evidence inside \`<board folder>/artifacts/<ticket key>/\`.
- Never merge a pull request, push to \`main\`, or ask the user a question. If blocked, set \`phase: "blocked"\` with \`blocker\` in \`supervisor-status.json\` and return to the orchestrator.
- Never start another \`supervisor\`. Start workers only as roles in \`<board folder>/roles/registry.md\`, reading that file right before each start, and tell every worker never to start subagents unless a skill step it runs requires one.
`;

/** Metro-safe copy of `apps/board/scripts/supervisor-rules.md`, verified byte-for-byte in tests. */
export const SUPERVISOR_RULES_MD = `# Supervisor mode rules

This file applies only when \`supervisors\` is \`true\` in \`board.json\` (or \`Builders:\` says \`supervisors on\`).

## Orchestrator

- **Multi-step ticket:** start one \`supervisor\` with \`delegate_task\` (\`role: "general"\`, \`isolation: "shared"\`, \`title: "[<ticket key>] supervisor"\`, target from \`<board folder>/roles/registry.md\`).
- **Small one-step job** (single-file doc/config tweak, one scout, one standalone check with no review loop): start one worker directly, with no supervisor.
- **Supervisor brief:** pass the ticket key, title, base, branch, worktree (if any), absolute paths to spec/design files verbatim (never paraphrase), board folder, project folder, pstack folder (on non-plugin providers), and two budgets:
  - **Worker budget:** max local workers and max cloud workers this supervisor may run at once, split across active supervisors so all budgets sum to at most \`builderCap\` (local) and \`cloudBuilderCap\` (cloud).
  - **Review template:** copy the board's review template facts verbatim (default \`Review loop\`, or \`off\`): author checks, each lane with its rule and source (pstack, machine, or project skill), quality checks, and \`blind-mutation\`. If the board's template changes while a supervisor works, that ticket finishes on the template in its brief.
- **Resume:** on \`Supervisor stuck:\` or an early exit with no handoff, resume the same supervisor thread with \`t3_thread_send\`. Never start a second supervisor for the same ticket. Never auto-resume after \`Supervisor stopped:\` (stopped by the user).
- **Handoff:** read the evidence files on disk (\`review-*-r*.md\`, \`ci-local.txt\`, \`quality.txt\`, \`blind.txt\`, \`readme-check*\`, \`smoke.txt\`), confirm every \`Head:\` matches the PR's real head (\`gh pr view\`) and the verifier differs from builder and supervisor, log any skipped lane or missing project skill in \`decisions.tsv\`, update \`tickets.json\` (\`stage: "awaiting_approval"\`, \`pr\`, \`headSha\`, \`verdicts\`, \`fixRounds\`, \`worktreePath\`, \`threads\`), and post \`merge_approval\` in \`foryou.jsonl\`.

## Supervisor

- **Hard limits:** never edit product code, merge, push to \`main\`, ask the user, start another \`supervisor\`, or write any board store file (\`tickets.json\`, \`cloud-runs.json\`, \`foryou.jsonl\`, \`decisions.tsv\`, \`preferences.md\`, \`board.json\`).
- **Progress file:** write only \`<board folder>/artifacts/<ticket key>/supervisor-status.json\` atomically (write \`.tmp\`, then \`mv\` into place) on start and on every phase, step, fix round, PR, head SHA, or cloud run change. Shape:
  \`{ "version": 1, "ticket": "<key>", "supervisorThreadId": "<from printenv T3CODE_THREAD_ID>", "phase": "planning|building|reviewing|fixing|verifying|handoff|blocked", "step": "<short line>", "fixRound": 0, "pr": 123, "headSha": "<sha>", "branch": "<branch>", "worktreePath": "<path>", "blocker": "<when blocked>", "cloudRuns": [...], "updatedAt": "<date -u +%Y-%m-%dT%H:%M:%SZ>" }\`
  Record every cloud worker in \`cloudRuns\` using the \`CloudRun\` shape (never in \`cloud-runs.json\`).
- **Workers & limits:** read \`<board folder>/roles/registry.md\` right before every start. Follow \`Runs\` (\`local\` uses \`delegate_task\`, \`cloud\` uses \`<board folder>/bin/agy-cloud.mjs\` or \`claude-cloud.mjs\`, never falling back to \`delegate_task\`). Stay within your brief's local and cloud worker budgets.
- **Waiting:** local \`delegate_task\` workers hold your turn automatically. After starting cloud run(s), run one background waiter and wait on it so only you wake:
  \`node <board folder>/bin/cloud-wait.mjs --repo https://github.com/13kparkin/agent-lab.git --branches <b1,b2,...> --interval 60 --timeout 1500\`
  On Antigravity run it with \`IsDaemon: false\` (\`WaitMsBeforeAsync: 500\`); on Claude pass the shell's \`task_id\` to \`t3_background_wait\`. Never use \`schedule_task\` or \`sleep\`. On exit, check progress or run \`bin/cloud-copy.mjs\`, update \`supervisor-status.json\`, and wait again while any cloud run is live.
- **Build & review:** pass your brief's author checks to the builder (\`task\`). Run the review template lanes in your brief using the board's existing review-loop rules. If templates are \`off\`, run no review lanes and no quality checks (the live test still runs). Tell every review lane to write \`<board folder>/artifacts/<ticket key>/review-<lane>-r<round>.md\` opening with:
  \`\`\`text
  Head: <commit sha>
  Round: <n>
  Findings: P0=<n> P1=<n> P2=<n> P3=<n>
  \`\`\`
  For cloud reviews, copy \`report.md\` with \`bin/cloud-copy.mjs\` and promote it unchanged to \`review-<lane>-r<round>.md\`.
- **Fixes:** on any P0, P1, or \`MUST KILL\`, bump \`fixRound\`, set \`phase: "fixing"\`, send findings to the builder, then re-review on the new head (\`r<fixRound>\`). After 2 unresolved fix rounds, set \`phase: "blocked"\` with \`blocker\` and return to the orchestrator.
- **Checks & live test:** run \`sonic\` for \`ci-local.txt\`, \`readme-check.txt\`, and any template quality checks (\`quality.txt\`, plus \`blind.txt\` if \`blind-mutation\` is in the template). Before starting an independent local \`verifier\`, acquire the board live-test lock:
  \`node <board folder>/bin/live-test-lock.mjs acquire <board folder> <ticket key> <supervisorThreadId>\`
  Run \`verifier\` on the PR head (\`smoke.txt\` + screenshots), then run \`release\` with the same arguments. Any \`FAIL\` loops to a fix round.
- **Handoff:** release any lock, set \`phase: "handoff"\`, and end your turn with zero open workers or waiters. Return PR URL, head SHA, branch, worktreePath, evidence file paths, lane verdicts, any skipped lane or missing project skill (with reason), and the verifier AC summary.
`;

export interface SupervisorAsset {
  readonly key: string;
  readonly path: string;
  readonly text: string;
}

/** Files written into a board folder when Supervisors is turned on, shared by desktop and phone. */
export const SUPERVISOR_BUNDLE_FILES: ReadonlyArray<SupervisorAsset> = [
  { key: "supervisor.md", path: SUPERVISOR_ROLE_PATH, text: SUPERVISOR_ROLE_MD },
  { key: SUPERVISOR_RULES_PATH, path: SUPERVISOR_RULES_PATH, text: SUPERVISOR_RULES_MD },
];
