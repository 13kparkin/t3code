import { useAtomValue } from "@effect/atom-react";
import {
  resolveProviderSkillsForCwd,
  resolveProvidersForCwd,
} from "@t3tools/client-runtime/providerSkills";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { ServerProviderSkill } from "@t3tools/contracts/server";
import * as Option from "effect/Option";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { createContext, useMemo } from "react";

import { engineBridge } from "../connection/bridge";
import { engineProvidersAtom } from "../state/server";
import { mergeSkills, parseAgentSkills } from "./agentSkills";

const NO_SKILLS: ReadonlyArray<ServerProviderSkill> = [];

const pstackCommitAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("pstack-commit"),
);

/** Lists the skills again when the checkout moved to another commit. */
export const markPstackReady = (registry: AtomRegistry.AtomRegistry, commit: string) => {
  registry.set(pstackCommitAtom, commit);
};

export const agentSkillsAtom = Atom.family((projectRoot: string) =>
  Atom.make((get): ReadonlyArray<ServerProviderSkill> => {
    get(pstackCommitAtom);
    let current = true;
    get.addFinalizer(() => {
      current = false;
    });
    void engineBridge.listAgentSkills(projectRoot).then(
      (listing) => {
        if (current) get.setSelf(parseAgentSkills(listing));
      },
      () => undefined,
    );
    return Option.getOrElse(get.self<ReadonlyArray<ServerProviderSkill>>(), () => NO_SKILLS);
  }).pipe(Atom.keepAlive, Atom.withLabel(`agent-skills:${projectRoot}`)),
);

export const SkillsContext = createContext<ReadonlyArray<ServerProviderSkill>>(NO_SKILLS);

/** The skills of the provider instance a thread runs on, which a `$name` in a message can name. */
export function useThreadSkills(
  project: EnvironmentProject,
  instanceId: string | undefined,
): ReadonlyArray<ServerProviderSkill> {
  const providers = useAtomValue(engineProvidersAtom);
  const { workspaceRoot: cwd } = project;
  const agents = useAtomValue(agentSkillsAtom(cwd));
  return useMemo(() => {
    const provider = resolveProvidersForCwd(providers, cwd).find(
      (entry) => entry.instanceId === instanceId,
    );
    return mergeSkills(
      provider === undefined ? NO_SKILLS : resolveProviderSkillsForCwd(provider, cwd),
      agents,
    );
  }, [providers, cwd, instanceId, agents]);
}
