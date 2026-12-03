---
name: poteto-agent
description: "Pstack workflow owner for long-lived T3 child sessions. Start a fresh poteto-agent for each new task and reuse one only when the new work strictly needs state that lives in it. Read poteto-mode before coordinating substantial work."
---

# Poteto agent

Read `<checkout>/agents/poteto-agent.md` in full and act as it. The checkout is the entry of `printenv CLAUDE_CODE_PLUGIN_DIRS` that holds `skills/pstack-t3/SKILL.md`, or, when that variable is unset, the pstack-t3 folder your task names. If you cannot read that file, your whole reply is `pstack not loaded:` and the path you tried.

Start a child only as a role in `registry.md` beside this file. Read that role's target there right before you start it. A `roleTargets` entry in `board.json` replaces that role's model and effort.
