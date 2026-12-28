import type { EngineSkillPort } from "@agent-board/app/chat/engineSkills";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider, ServerProviderSkill } from "@t3tools/contracts/server";
import type { AtomRegistry } from "effect/reactivity";
import { useMemo } from "react";

import {
  browseEngineDirectory,
  engineFiles,
  engineSettingsAtom,
  engineStatusAtom,
  environmentProjects,
} from "../connection/engine";
import {
  combineMobileAgentSkills,
  createMobileAgentSkillsStore,
  readOptionalSkillFile,
} from "./agentSkillsStore";

function mobileSkillPort(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
): EngineSkillPort {
  const files = engineFiles(registry, environmentId);
  return {
    browse: (partialPath) => browseEngineDirectory(registry, environmentId, partialPath),
    readFile: readOptionalSkillFile((cwd, absolutePath) => files.read(cwd, absolutePath)),
  };
}

const mobileSkillsStore = createMobileAgentSkillsStore({
  statusAtom: engineStatusAtom,
  projectsAtom: environmentProjects.projectsAtom,
  settingsAtom: engineSettingsAtom,
  skillPort: mobileSkillPort,
});

export const triggerMobileAgentSkills = mobileSkillsStore.trigger;

export function useMobileAgentSkills(
  environmentId: EnvironmentId,
  cwd: string,
  providers: ReadonlyArray<ServerProvider> | undefined,
): ReadonlyArray<ServerProviderSkill> {
  const hostSkills = useAtomValue(mobileSkillsStore.hostSkillsAtom(environmentId));
  const projectSkills = useAtomValue(
    mobileSkillsStore.projectSkillsAtom(`${environmentId}\0${cwd}`),
  );
  return useMemo(
    () => combineMobileAgentSkills(projectSkills, hostSkills, providers),
    [projectSkills, hostSkills, providers],
  );
}
