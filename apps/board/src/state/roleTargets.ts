import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, OrchestrationV2ThreadShell, ServerProvider } from "@t3tools/contracts";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { engineBridge } from "../connection/bridge";
import type { RoleOverride } from "../domain/board";
import { agentsInstanceId, baseInstanceId } from "../domain/orchestratorInstanceId";
import { planAgentsInstance } from "../orchestrator/orchestratorInstance";
import {
  registryText,
  type RoleContext,
  resolveRoles,
  ROLES,
  roleTargetProblem,
} from "../orchestrator/roles";
import { defaultPick, pickableInstances } from "../providers/providers";
import {
  changeRoleDefault,
  listBoards,
  readBoard,
  updateBoard,
  writeRegistry,
} from "../store/boardFiles";
import { type LocalState, localState, localStateField } from "../store/localState";
import { runOnePerKey } from "../worktrees/mergeCleanup";
import { applyRoleTargetRequests, setRoleTarget } from "../store/roleTargets";
import { boardEngine, projectBoardsAtom } from "./boards";
import { environmentProjects, environmentSnapshotAtom } from "./projects";
import { engineProvidersAtom, engineSettingsAtom, serverEnvironment } from "./server";

type RoleProject = Pick<EnvironmentProject, "id" | "environmentId" | "workspaceRoot">;

const roleDefaults = localStateField("roleDefaults");
/** Each role's pick for every board, from this app's own settings. */
export const roleDefaultsAtom = roleDefaults.atom;

/** What a board's roles resolve against: its orchestrator's instance, or the default pick before it has one. */
export function roleContext(
  providers: ReadonlyArray<ServerProvider>,
  threads: ReadonlyArray<OrchestrationV2ThreadShell> | undefined,
  orchestratorThreadId: string | null,
) {
  const instances = pickableInstances(providers);
  const thread = threads?.find((shell) => shell.id === orchestratorThreadId);
  const id =
    thread === undefined
      ? defaultPick(instances).value.instanceId
      : baseInstanceId(thread.modelSelection.instanceId);
  const drivers = Object.fromEntries(providers.map((entry) => [entry.instanceId, entry.driver]));
  return { instances, drivers, boardInstanceId: id || null, nowMs: Date.now() };
}

const contextFor = (
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  orchestratorThreadId: string | null,
) =>
  roleContext(
    registry.get(engineProvidersAtom),
    registry.get(environmentSnapshotAtom(environmentId))?.threads,
    orchestratorThreadId,
  );

export const activeBoardsAtom = Atom.make((get) =>
  get(environmentProjects.projectsAtom)
    .filter((project) => project.archivedAt == null)
    .flatMap((project) => {
      const boards = get(projectBoardsAtom(project.id));
      if (boards.status !== "ready") return [];
      return boards.boards.flatMap((listed) =>
        listed.ok && !listed.board.archived ? [{ project, listed }] : [],
      );
    }),
).pipe(Atom.withLabel("active-boards"));

async function createMissingAgentsInstances(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  bases: ReadonlyArray<{ readonly instanceId: string; readonly driver: string }>,
) {
  const settings = registry.get(engineSettingsAtom);
  // Before the settings load nothing is known missing; the orchestrator's launch makes its own copy.
  if (settings === null) return;
  const missing = bases.filter(
    (base) => !Object.hasOwn(settings.providerInstances, agentsInstanceId(base.instanceId)),
  );
  if (missing.length === 0) return;
  const pstack = await engineBridge.ensurePstack();
  if (!pstack.ok) throw new Error(`pstack not loaded: ${pstack.reason}`);
  const { run } = boardEngine(registry, environmentId);
  for (const base of missing) {
    const { mutation } = planAgentsInstance({
      providerInstances: settings.providerInstances,
      base,
      pluginDir: pstack.dir,
    });
    if (mutation === null) continue;
    await run(
      runAtomCommand(
        registry,
        serverEnvironment.updateSettings,
        { environmentId, input: { patch: {}, providerInstanceMutation: mutation } },
        { reportFailure: false },
      ),
    );
  }
}

/**
 * Resolves the board's roles from its own picks, the all-boards picks and the roles' own models,
 * and writes them as its `roles/registry.md`, the one place agents read a target. `boardInstanceId`
 * is the orchestrator's instance when the board's thread does not have it yet.
 */
export async function writeBoardRegistry(
  registry: AtomRegistry.AtomRegistry,
  project: RoleProject,
  folder: string,
  boardInstanceId?: string,
): Promise<void> {
  const { files } = boardEngine(registry, project.environmentId);
  const read = await readBoard(files, project.workspaceRoot, folder);
  const local = (await localState.read()).roleDefaults;
  // A board with no copy yet takes this client's picks, so one client's picks reach every client.
  const board =
    read.roleDefaults === undefined && Object.keys(local).length > 0
      ? await updateBoard(files, project.workspaceRoot, folder, { roleDefaults: local })
      : read;
  const context = contextFor(registry, project.environmentId, board.orchestratorThreadId);
  const resolved = resolveRoles(
    ROLES,
    { board: board.roleTargets, allBoards: board.roleDefaults },
    boardInstanceId === undefined ? context : { ...context, boardInstanceId },
  );
  const used = new Set(resolved.map((role) => role.target.providerInstanceId));
  await createMissingAgentsInstances(
    registry,
    project.environmentId,
    context.instances.filter((instance) => used.has(agentsInstanceId(instance.instanceId))),
  );
  await writeRegistry(files, project.workspaceRoot, folder, registryText(resolved));
}

/** Checks, then saves one role's pick on one board and rewrites its registry. Resolves to the problem, or null once saved. */
export async function saveRoleTarget(
  registry: AtomRegistry.AtomRegistry,
  project: RoleProject,
  folder: string,
  role: string,
  target: RoleOverride | null,
  context: RoleContext,
): Promise<string | null> {
  const { files } = boardEngine(registry, project.environmentId);
  const problem = await setRoleTarget(files, project.workspaceRoot, folder, role, target, context);
  if (problem !== null) return problem;
  try {
    await writeBoardRegistry(registry, project, folder);
    return null;
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  } finally {
    registry.refresh(projectBoardsAtom(project.id));
  }
}

/** Checks, then saves one role's pick for every board and rewrites each unarchived board's registry. Resolves to the problems, or null. */
export async function saveRoleDefault(
  registry: AtomRegistry.AtomRegistry,
  role: string,
  target: RoleOverride | null,
  context: RoleContext,
): Promise<string | null> {
  const problem = roleTargetProblem(role, target, context);
  if (problem !== null) return problem;
  let saved: LocalState["roleDefaults"];
  try {
    saved = (
      await roleDefaults.change(registry, ({ [role]: _replaced, ...others }) =>
        target === null ? others : { ...others, [role]: target },
      )
    ).roleDefaults;
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  }
  const failures: string[] = [];
  for (const project of registry.get(environmentProjects.projectsAtom)) {
    if (project.archivedAt != null) continue;
    try {
      const files = boardEngine(registry, project.environmentId).files;
      for (const listed of await listBoards(files, project.workspaceRoot, false)) {
        if (!listed.ok || listed.board.archived) continue;
        await changeRoleDefault(files, project.workspaceRoot, listed.folder, role, target, saved)
          .then(() => writeBoardRegistry(registry, project, listed.folder))
          .catch((failure) =>
            failures.push(
              `${project.title} / ${listed.board.name}: ${failure instanceof Error ? failure.message : String(failure)}`,
            ),
          );
      }
    } catch (failure) {
      failures.push(
        `${project.title}: ${failure instanceof Error ? failure.message : String(failure)}`,
      );
    }
  }
  return failures.length === 0 ? null : failures.join("\n");
}

/** Applies the board's open `role_target` items, then rewrites its registry. */
export function runRoleTargetRequests(
  registry: AtomRegistry.AtomRegistry,
  project: RoleProject,
  storeKey: string,
  folder: string,
  forYou: string,
): void {
  runOnePerKey(`role-targets:${storeKey}`, async () => {
    const boards = registry.get(projectBoardsAtom(project.id));
    if (boards.status !== "ready") return;
    const listed = boards.boards.find((entry) => entry.ok && entry.folder === folder);
    const held = listed?.ok === true ? listed.board : null;
    const applied = await applyRoleTargetRequests(
      boardEngine(registry, project.environmentId).files,
      project.workspaceRoot,
      folder,
      contextFor(registry, project.environmentId, held?.orchestratorThreadId ?? null),
      forYou,
      held,
    );
    if (!applied) return;
    try {
      await writeBoardRegistry(registry, project, folder);
    } finally {
      registry.refresh(projectBoardsAtom(project.id));
    }
  });
}
