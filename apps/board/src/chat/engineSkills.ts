import type { ServerProvider, ServerProviderSkill, ServerSettings } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { isBoardInstance } from "../domain/orchestratorInstanceId";
import {
  AGENTS_SCOPE,
  isSafeSkillPath,
  normalizeSkillName,
  normalizeSkillPath,
  parseSkillDocument,
} from "./agentSkills";

export const DEFAULT_PSTACK_DIR = "~/.agent-board/pstack-t3";
const PLUGIN_DIRS_ENV = "CLAUDE_CODE_PLUGIN_DIRS";
const PSTACK_PREFIX = "pstack-t3:";
const DEFAULT_SCAN_CONCURRENCY = 6;
const isStringValue = Schema.is(Schema.String);

export interface EngineSkillPort {
  readonly browse: (
    partialPath: string,
  ) => Promise<ReadonlyArray<{ readonly name: string; readonly fullPath: string }>>;
  readonly readFile: (cwd: string, absolutePath: string) => Promise<string | null>;
}

type InstanceEnvMap = Readonly<
  Record<
    string,
    {
      readonly environment?: ServerSettings["providerInstances"][keyof ServerSettings["providerInstances"]]["environment"];
    }
  >
>;

/** Resolves the pstack-t3 directory from a configured `board-*` Claude instance, else the default home path. */
export function resolveEnginePstackDir(providerInstances: InstanceEnvMap | undefined): string {
  if (providerInstances !== undefined) {
    for (const [instanceId, instance] of Object.entries(providerInstances)) {
      if (!isBoardInstance(instanceId)) continue;
      for (const variable of instance.environment ?? []) {
        if (
          variable.name === PLUGIN_DIRS_ENV &&
          isStringValue(variable.value) &&
          variable.value.trim() !== ""
        ) {
          return normalizeSkillPath(variable.value.trim());
        }
      }
    }
  }
  return DEFAULT_PSTACK_DIR;
}

/** Lists and parses each child folder's `SKILL.md` under one root directory with bounded concurrency. Missing roots return `[]`. */
export async function scanEngineSkillRoot(
  port: EngineSkillPort,
  cwd: string,
  rootWithTrailingSlash: string,
  concurrency = DEFAULT_SCAN_CONCURRENCY,
): Promise<ReadonlyArray<ServerProviderSkill>> {
  let entries: ReadonlyArray<{ readonly name: string; readonly fullPath: string }>;
  try {
    entries = await port.browse(rootWithTrailingSlash);
  } catch {
    return [];
  }
  if (entries.length === 0) return [];
  const results = new Array<ServerProviderSkill | null>(entries.length).fill(null);
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, Math.floor(concurrency)), entries.length);
  const runWorker = async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= entries.length) return;
      const entry = entries[index];
      if (entry === undefined) continue;
      const skillPath = `${normalizeSkillPath(entry.fullPath)}/SKILL.md`;
      if (!isSafeSkillPath(skillPath)) continue;
      let content: string | null;
      try {
        content = await port.readFile(cwd, skillPath);
      } catch {
        content = null;
      }
      if (content !== null) {
        results[index] = parseSkillDocument(skillPath, content);
      }
    }
  };
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results.filter((skill): skill is ServerProviderSkill => skill !== null);
}

/** Combines multiple skill roots in precedence order (first root wins on normalized name). */
export function combineSkillRoots(
  roots: ReadonlyArray<ReadonlyArray<ServerProviderSkill>>,
): ReadonlyArray<ServerProviderSkill> {
  const byName = new Map<string, ServerProviderSkill>();
  for (const root of roots) {
    for (const skill of root) {
      const key = normalizeSkillName(skill.name);
      if (!byName.has(key)) byName.set(key, skill);
    }
  }
  return [...byName.values()];
}

/**
 * Zero-RPC instant fallback: harvests `pstack-t3:*` skills already reported in memory by any
 * Claude instance so the mobile slash menu populates immediately while the live host scan runs.
 */
export function fallbackPstackSkillsFromProviders(
  providers: ReadonlyArray<Pick<ServerProvider, "driver" | "skills">> | undefined,
): ReadonlyArray<ServerProviderSkill> {
  if (providers === undefined || providers.length === 0) return [];
  const byName = new Map<string, ServerProviderSkill>();
  for (const provider of providers) {
    if (provider.driver !== "claudeAgent") continue;
    for (const skill of provider.skills) {
      const normalized = normalizeSkillName(skill.name);
      if (!normalized.startsWith(PSTACK_PREFIX)) continue;
      if (!isSafeSkillPath(skill.path)) continue;
      const bareName = skill.name.trim().slice(PSTACK_PREFIX.length);
      if (bareName === "") continue;
      const key = normalizeSkillName(bareName);
      if (byName.has(key)) continue;
      byName.set(key, {
        name: bareName,
        path: skill.path,
        scope: AGENTS_SCOPE,
        enabled: skill.enabled,
        ...(skill.description === undefined ? {} : { description: skill.description }),
        ...(skill.shortDescription === undefined
          ? {}
          : { shortDescription: skill.shortDescription }),
        ...(skill.userInvocable === undefined ? {} : { userInvocable: skill.userInvocable }),
        ...(skill.userInvocationOnly === undefined
          ? {}
          : { userInvocationOnly: skill.userInvocationOnly }),
      });
    }
  }
  return [...byName.values()];
}
