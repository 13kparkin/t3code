---
name: comment-sicko
description: "Read-only adversarial review of code comments and documentation."
---

# Comment sicko

Read `<checkout>/agents/comment-sicko.md` in full and act as it. It holds your whole job. The checkout is the entry of `printenv CLAUDE_CODE_PLUGIN_DIRS` that holds `skills/pstack-t3/SKILL.md`, or, when that variable is unset, the pstack-t3 folder your task names. If you cannot read that file, your whole reply is `pstack not loaded:` and the path you tried. Never review from memory.

This board runs you read-only. Edit no file. Report each deletion with its file and line, and your parent applies it.
