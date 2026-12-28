import { normalizeSkillPath } from "@agent-board/app/chat/agentSkills";
import {
  combineSkillRoots,
  type EngineSkillPort,
  fallbackPstackSkillsFromProviders,
  resolveEnginePstackDir,
  scanEngineSkillRoot,
} from "@agent-board/app/chat/engineSkills";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProjectReadFileError } from "@t3tools/contracts/project";
import type { ServerProvider, ServerProviderSkill } from "@t3tools/contracts/server";
import type { ServerSettings } from "@t3tools/contracts/settings";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom, type AtomRegistry } from "effect/reactivity";

const isReadFileError = Schema.is(ProjectReadFileError);

export const readOptionalSkillFile =
  (read: EngineSkillPort["readFile"]): EngineSkillPort["readFile"] =>
  (cwd, absolutePath) =>
    read(cwd, absolutePath).catch((failure) => {
      if (isReadFileError(failure)) return null;
      throw failure;
    });

interface HostScanState {
  readonly scanKey: string;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
}

export interface MobileAgentSkillsDeps {
  readonly statusAtom: Atom.Atom<
    | { readonly kind: "connected"; readonly environmentId: EnvironmentId }
    | { readonly kind: string }
  >;
  readonly projectsAtom: Atom.Atom<
    ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly workspaceRoot: string }>
  >;
  readonly settingsAtom: Atom.Atom<Pick<ServerSettings, "providerInstances"> | null>;
  readonly skillPort: (
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentId,
  ) => EngineSkillPort;
}

export function createMobileAgentSkillsStore(deps: MobileAgentSkillsDeps) {
  const triggeredAtom = Atom.make(false).pipe(
    Atom.keepAlive,
    Atom.withLabel("mobile-skills-triggered"),
  );

  const trigger = (registry: AtomRegistry.AtomRegistry) => {
    if (!registry.get(triggeredAtom)) {
      registry.set(triggeredAtom, true);
    }
  };

  const hostScanAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): HostScanState | null => {
      const previous = Option.getOrElse(get.self<HostScanState | null>(), () => null);
      if (!get(triggeredAtom)) return previous;
      const status = get(deps.statusAtom);
      if (
        status.kind !== "connected" ||
        !("environmentId" in status) ||
        status.environmentId !== environmentId
      ) {
        return previous;
      }
      const project = get(deps.projectsAtom).find((entry) => entry.environmentId === environmentId);
      if (project === undefined) return previous;
      const pstackDir = resolveEnginePstackDir(get(deps.settingsAtom)?.providerInstances);
      const scanKey = `${project.workspaceRoot}\0${pstackDir}`;
      if (previous === null || previous.scanKey !== scanKey) {
        let current = true;
        get.addFinalizer(() => {
          current = false;
        });
        const port = deps.skillPort(get.registry, environmentId);
        void Promise.all([
          scanEngineSkillRoot(port, project.workspaceRoot, "~/.agents/skills/"),
          scanEngineSkillRoot(port, project.workspaceRoot, `${pstackDir}/skills/`),
        ]).then(
          ([home, pstack]) => {
            if (current) get.setSelf({ scanKey, skills: combineSkillRoots([home, pstack]) });
          },
          () => undefined,
        );
      }
      return previous;
    }).pipe(Atom.keepAlive, Atom.withLabel(`mobile-host-skills-scan:${environmentId}`)),
  );

  const hostSkillsAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.map(hostScanAtom(environmentId), (scan) => scan?.skills ?? null).pipe(
      Atom.withLabel(`mobile-host-skills:${environmentId}`),
    ),
  );

  const projectSkillsAtom = Atom.family((key: string) =>
    Atom.make((get): ReadonlyArray<ServerProviderSkill> | null => {
      const previous = Option.getOrElse(
        get.self<ReadonlyArray<ServerProviderSkill> | null>(),
        () => null,
      );
      if (!get(triggeredAtom)) return previous;
      const split = key.indexOf("\0");
      if (split === -1) return previous;
      const environmentId = EnvironmentId.make(key.slice(0, split));
      const status = get(deps.statusAtom);
      if (
        status.kind !== "connected" ||
        !("environmentId" in status) ||
        status.environmentId !== environmentId
      ) {
        return previous;
      }
      const cwd = key.slice(split + 1);
      if (previous === null) {
        let current = true;
        get.addFinalizer(() => {
          current = false;
        });
        const port = deps.skillPort(get.registry, environmentId);
        void scanEngineSkillRoot(port, cwd, `${normalizeSkillPath(cwd)}/.agents/skills/`).then(
          (skills) => {
            if (current) get.setSelf(skills);
          },
          () => undefined,
        );
      }
      return previous;
    }).pipe(Atom.keepAlive, Atom.withLabel(`mobile-project-skills:${key}`)),
  );

  return { trigger, hostSkillsAtom, projectSkillsAtom };
}

const EMPTY_SKILLS: ReadonlyArray<ServerProviderSkill> = [];

export function combineMobileAgentSkills(
  projectSkills: ReadonlyArray<ServerProviderSkill> | null,
  hostSkills: ReadonlyArray<ServerProviderSkill> | null,
  providers: ReadonlyArray<Pick<ServerProvider, "driver" | "skills">> | undefined,
): ReadonlyArray<ServerProviderSkill> {
  return combineSkillRoots([
    projectSkills ?? EMPTY_SKILLS,
    hostSkills ?? fallbackPstackSkillsFromProviders(providers),
  ]);
}
