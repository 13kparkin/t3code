import { normalizeSkillPath } from "@agent-board/app/chat/agentSkills";
import {
  combineSkillRoots,
  type EngineSkillPort,
  fallbackPstackSkillsFromProviders,
  resolveEnginePstackDir,
  scanEngineSkillRoot,
} from "@agent-board/app/chat/engineSkills";
import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId, type ServerProvider, type ServerProviderSkill } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { useMemo } from "react";

import {
  browseEngineDirectory,
  engineFiles,
  engineSettingsAtom,
  engineStatusAtom,
  environmentProjects,
} from "../connection/engine";

const skillsTriggeredAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-skills-triggered"),
);

export const triggerMobileAgentSkills = (registry: AtomRegistry.AtomRegistry) => {
  if (!registry.get(skillsTriggeredAtom)) {
    registry.set(skillsTriggeredAtom, true);
  }
};

function mobileSkillPort(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
): EngineSkillPort {
  const files = engineFiles(registry, environmentId);
  return {
    browse: (partialPath) => browseEngineDirectory(registry, environmentId, partialPath),
    readFile: (cwd, absolutePath) => files.read(cwd, absolutePath),
  };
}

const startedHostScans = new Set<string>();
const startedProjectScans = new Set<string>();

/** Scans `~/.agents/skills/` and `<pstackDir>/skills/` once per environment after `/` or `$` is first opened. */
const hostAgentSkillsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): ReadonlyArray<ServerProviderSkill> | null => {
    if (!get(skillsTriggeredAtom)) return null;
    const status = get(engineStatusAtom);
    if (status.kind !== "connected" || status.environmentId !== environmentId) return null;
    const project = get(environmentProjects.projectsAtom).find(
      (entry) => entry.environmentId === environmentId,
    );
    if (project === undefined) return null;
    const pstackDir = resolveEnginePstackDir(get(engineSettingsAtom)?.providerInstances);
    const scanKey = `${environmentId}\0${pstackDir}`;
    if (!startedHostScans.has(scanKey)) {
      startedHostScans.add(scanKey);
      const port = mobileSkillPort(get.registry, environmentId);
      void Promise.all([
        scanEngineSkillRoot(port, project.workspaceRoot, "~/.agents/skills/"),
        scanEngineSkillRoot(port, project.workspaceRoot, `${pstackDir}/skills/`),
      ]).then(
        ([home, pstack]) => {
          get.setSelf(combineSkillRoots([home, pstack]));
        },
        () => {
          startedHostScans.delete(scanKey);
        },
      );
    }
    return Option.getOrElse(get.self<ReadonlyArray<ServerProviderSkill> | null>(), () => null);
  }).pipe(Atom.keepAlive, Atom.withLabel(`mobile-host-skills:${environmentId}`)),
);

/** Scans `<cwd>/.agents/skills/` once per project after `/` or `$` is first opened. */
const projectAgentSkillsAtom = Atom.family((key: string) =>
  Atom.make((get): ReadonlyArray<ServerProviderSkill> | null => {
    if (!get(skillsTriggeredAtom)) return null;
    const split = key.indexOf("\0");
    if (split === -1) return null;
    const environmentId = EnvironmentId.make(key.slice(0, split));
    const status = get(engineStatusAtom);
    if (status.kind !== "connected" || status.environmentId !== environmentId) return null;
    const cwd = key.slice(split + 1);
    if (!startedProjectScans.has(key)) {
      startedProjectScans.add(key);
      const port = mobileSkillPort(get.registry, environmentId);
      void scanEngineSkillRoot(port, cwd, `${normalizeSkillPath(cwd)}/.agents/skills/`).then(
        (skills) => get.setSelf(skills),
        () => {
          startedProjectScans.delete(key);
        },
      );
    }
    return Option.getOrElse(get.self<ReadonlyArray<ServerProviderSkill> | null>(), () => null);
  }).pipe(Atom.keepAlive, Atom.withLabel(`mobile-project-skills:${key}`)),
);

const EMPTY_SKILLS: ReadonlyArray<ServerProviderSkill> = [];

/**
 * Returns live host + project `.agents`/`pstack-t3` skills once scanned, falling back immediately
 * to any in-memory Claude `pstack-t3:*` skills while the first scan is in flight.
 */
export function useMobileAgentSkills(
  environmentId: EnvironmentId,
  cwd: string,
  providers: ReadonlyArray<ServerProvider> | undefined,
): ReadonlyArray<ServerProviderSkill> {
  const hostSkills = useAtomValue(hostAgentSkillsAtom(environmentId));
  const projectSkills = useAtomValue(projectAgentSkillsAtom(`${environmentId}\0${cwd}`));
  const fallback = useMemo(() => fallbackPstackSkillsFromProviders(providers), [providers]);
  return useMemo(
    () => combineSkillRoots([projectSkills ?? EMPTY_SKILLS, hostSkills ?? fallback]),
    [projectSkills, hostSkills, fallback],
  );
}
