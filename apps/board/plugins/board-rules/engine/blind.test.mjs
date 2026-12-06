import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";

import { handle } from "./hook.mjs";

function makeEnvironment() {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "board-rules-blind-"));
  const rulesDir = NodePath.join(root, "agent", "rules");
  NodeFS.mkdirSync(rulesDir, { recursive: true });
  return {
    root,
    env: { OMP_KIT_RULES_DIR: rulesDir, CLAUDE_PLUGIN_DATA: NodePath.join(root, "data") },
  };
}

NodeTest.describe("board-rules blind-mutator allowlist", () => {
  const BLIND = NodePath.join(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "board-blind-folder-")),
    "blind",
  );
  const prompt = `Read /b/roles/blind-mutator.md and act as that role.\n\nBlind folder: ${BLIND}\n\nPlant bugs.`;
  for (const [name, tool, input, allowed] of [
    ["its role file", "Read", { file_path: "/b/roles/blind-mutator.md" }, true],
    ["a copied source file", "Read", { file_path: `${BLIND}/src/a.ts` }, true],
    [
      "a mutant it writes",
      "Write",
      { file_path: `${BLIND}/mutants/01/src/a.ts`, content: "x" },
      true,
    ],
    ["the copy a mutant is diffed against", "Edit", { file_path: `${BLIND}/src/a.ts` }, false],
    ["a Glob inside the folder", "Glob", { path: BLIND, pattern: "src/**/*.ts" }, true],
    ["a test beside the source", "Read", { file_path: "/repo/src/a.test.ts" }, false],
    ["a path that climbs out", "Read", { file_path: `${BLIND}/../../T-1/smoke.txt` }, false],
    ["a Glob with no path", "Glob", { pattern: "**/*.test.ts" }, false],
    ["a Glob pattern that climbs out", "Grep", { path: BLIND, pattern: "x", glob: "../**" }, false],
    ["an absolute Glob pattern", "Glob", { path: BLIND, pattern: "/etc/**" }, false],
    ["a Glob pattern that climbs out", "Glob", { path: BLIND, pattern: "../x/**" }, false],
    ["a shell command", "Bash", { command: `cat ${BLIND}/src/a.ts` }, false],
    ["another tool", "WebFetch", { url: "https://example.com" }, false],
  ]) {
    NodeTest.test(
      `Given a blind-mutator session, when it calls ${tool} on ${name}, then the hook ${allowed ? "allows" : "denies"} it`,
      (t) => {
        const { root, env } = makeEnvironment();
        t.after(() => NodeFS.rmSync(root, { recursive: true, force: true }));
        handle({ session_id: "blind", hook_event_name: "UserPromptSubmit", prompt }, env);
        const result = handle(
          {
            session_id: "blind",
            hook_event_name: "PreToolUse",
            tool_name: tool,
            tool_use_id: "toolu_1",
            cwd: "/repo",
            tool_input: input,
          },
          env,
        );
        NodeAssert.equal(result?.hookSpecificOutput.permissionDecision === "deny", !allowed);
      },
    );
  }

  NodeTest.test(
    "Given a blind-mutator task that names no Blind folder, when it reads a copied file, then the hook denies it",
    (t) => {
      const { root, env } = makeEnvironment();
      t.after(() => NodeFS.rmSync(root, { recursive: true, force: true }));
      handle(
        {
          session_id: "nofolder",
          hook_event_name: "UserPromptSubmit",
          prompt: "Read /b/roles/blind-mutator.md and act as that role.",
        },
        env,
      );
      const result = handle(
        {
          session_id: "nofolder",
          hook_event_name: "PreToolUse",
          tool_name: "Read",
          tool_use_id: "t",
          cwd: "/repo",
          tool_input: { file_path: `${BLIND}/src/a.ts` },
        },
        env,
      );
      NodeAssert.equal(result?.hookSpecificOutput.permissionDecision, "deny");
    },
  );

  NodeTest.test(
    "Given a blind-mutator session, when the hook allows a call, then it marks the Blind folder as guarded",
    (t) => {
      const { root, env } = makeEnvironment();
      t.after(() => NodeFS.rmSync(root, { recursive: true, force: true }));
      handle({ session_id: "guard", hook_event_name: "UserPromptSubmit", prompt }, env);
      handle(
        {
          session_id: "guard",
          hook_event_name: "PreToolUse",
          tool_name: "Read",
          tool_use_id: "t",
          cwd: "/repo",
          tool_input: { file_path: `${BLIND}/src/a.ts` },
        },
        env,
      );
      NodeAssert.equal(NodeFS.existsSync(NodePath.join(BLIND, ".guarded")), true);
    },
  );
});
