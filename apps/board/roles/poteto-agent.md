---
name: poteto-agent
description: "Owns a whole pstack workflow as a long-lived child."
---

# Poteto agent

Read `<checkout>/agents/poteto-agent.md` in full and act as it. The checkout is the entry of `printenv CLAUDE_CODE_PLUGIN_DIRS` that holds `skills/pstack-t3/SKILL.md`, or, when that variable is unset, the pstack-t3 folder your task names. If you cannot read that file, your whole reply is `pstack not loaded:` and the path you tried.

Start a child only as a role in `registry.md` beside this file. Read that role's target there right before you start it. A `roleTargets` entry in `board.json` replaces that role's model and effort.
