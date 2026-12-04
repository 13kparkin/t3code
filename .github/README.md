<p align="center">
  <img src="../apps/board/docs/media/agent-board-mark.svg" width="80" height="80" alt="Agent Board mark" />
</p>

<h1 align="center">Agent Board</h1>

<p align="center">One board and one orchestrator for all your coding agents.</p>

<p align="center">
  <a href="https://github.com/13kparkin/t3code/releases/latest"><strong>Download</strong></a> ·
  <a href="https://github.com/13kparkin/t3code/releases/latest">Phone APK</a> ·
  <a href="../apps/board/README.md">Docs</a> ·
  <a href="https://github.com/pingdotgg/t3code">Upstream</a>
</p>

<p align="center">
  <img src="../apps/board/docs/media/readme-hero.png" width="100%" alt="Agent Board showing the T3-board project: the orchestrator card, calls, artifacts and planned order on top, For you, To do, Running and Waiting lanes below, and the orchestrator chat on the right." />
</p>

**Agent Board is an unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code).**
**It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.**

Agent Board changes how you work with coding agents.
It is a desktop app, with a phone app, that runs projects through an orchestrator agent and a board of tickets on the T3 Code engine.

## Why a board

Today every harness gives you a chat per agent, and you jump between chats to keep track.
Agent Board puts the work on a board instead.
Tickets sit in lanes, so it is easy to see and organize many agents at once.
You talk to one orchestrator, a single orchestration layer.
It plans tickets, starts the agents, and brings back what needs you.

Work is organized per body of work, not per repo.
A production-grade repo carries several streams of work at once, so one project (repo) can hold many boards.
Each board has its own orchestrator, tickets and agents.

## What it does

- **Orchestrator and tickets.** Each board has an orchestrator agent that you chat with. Its tickets sit on a canvas in lanes, and each card shows what its agents are doing.
- **Review loop.** Every ticket runs the board's review template. The builder runs its checks, then the orchestrator starts reviewer agents.
- **For you.** Open questions and approvals collect in one list.
- **Source control and pull requests.** A ticket shows its changes, diffs, commits, pull request, checks and merge readiness.
- **Calls.** On Windows, the board records Chrome's audio and your microphone, then your engine transcribes the call. The orchestrator files the notes on tickets and drafts new tickets for you to approve.
- **Phone app.** An Android app shows the For you list, the running tickets and the orchestrator chat. It pairs with your engine over the local network, Tailscale or the engine's T3 Connect tunnel.

## Install

| Platform        | File                                                                                                             |
| --------------- | ---------------------------------------------------------------------------------------------------------------- |
| Windows desktop | `Agent-Board-Setup-<version>.exe` from the [latest release](https://github.com/13kparkin/t3code/releases/latest) |
| Android phone   | The phone APK attached to the same [release](https://github.com/13kparkin/t3code/releases/latest)                |

### Windows desktop

Run the installer for a per-user install.
The installer is not code signed, so Windows SmartScreen warns on first run.

The app uses the T3 Code engine as a background service in WSL.
If the engine is missing, the app asks before it installs it.

Starting an orchestrator needs the `pstack-t3` skills, which are in a private repository.
[pstack skills](../apps/board/README.md#pstack-skills) says how the app loads them.

### Android phone

There is no Play Store build.
Open the APK on the phone and allow "Install unknown apps" for the browser.
[Phone app](../apps/board/README.md#phone-app) covers pairing and notifications.

## Run from source

Follow [Run](../apps/board/README.md#run) in the Agent Board README.
[The full README](../apps/board/README.md) describes every feature.

## Upstream

Board code stays in `apps/board/`, apart from [a few paths its check allows](../apps/board/scripts/check-engine-untouched.mjs), so upstream merges stay clean.
T3 Code's own README is [`README.md`](../README.md) at the root.

## License and trademark

The source code is under the [MIT License](../LICENSE).
The license does not cover T3 Tools, Inc.'s names, logos or icons.
See the [trademark policy](../TRADEMARK.md).
