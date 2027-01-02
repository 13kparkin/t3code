import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { markPstackReady } from "../chat/skills";
import { engineBridge } from "../connection/bridge";
import { inBatches } from "../domain/batches";
import {
  type Board,
  BOARDS_DIR,
  cloudSettings,
  effectiveAutoRouting,
  type RoleOverride,
  withPick,
  withRoleTarget,
} from "../domain/board";
import { agentsInstanceId } from "../domain/orchestratorInstanceId";
import type { LivePricingSnapshot } from "../domain/routingCatalog";
import { nullIfTooLarge } from "../domain/storeRead";
import { parseTickets } from "../domain/ticket";
import { roleContext } from "../orchestrator/boardRoles";
import { planAgentsInstance } from "../orchestrator/orchestratorInstance";
import {
  registryText,
  type RoleContext,
  resolveRoles,
  ROLES,
  roleTargetProblem,
} from "../orchestrator/roles";
import { rolesForBoard } from "../orchestrator/roleSpecs";
import { RoutingService } from "../routing";
import { listBoards, readBoard, updateBoard, writeRegistry } from "../store/boardFiles";
import { unattended } from "../store/unattended";
import { type LocalState, localState, localStateField } from "../store/localState";
import { runOnePerKey } from "../worktrees/mergeCleanup";
import { applyRoleTargetRequests } from "../store/roleTargets";
import {
  boardEngine,
  projectBoardsAtom,
  reloadBoard,
  saveBoardChange,
  showPending,
} from "./boards";
import { environmentProjects, environmentSnapshotAtom } from "./projects";
import { engineProvidersAtom, engineSettingsAtom, serverEnvironment } from "./server";

type RoleProject = Pick<EnvironmentProject, "id" | "environmentId" | "workspaceRoot">;

const roleDefaults = localStateField("roleDefaults");
/** Each role's pick for every board, from this app's own settings. */
export const roleDefaultsAtom = roleDefaults.atom;

const autoRoutingDefault = localStateField("autoRouting");
export const autoRoutingDefaultAtom = autoRoutingDefault.atom;
export { autoRoutingDefault, roleContext };

const routingService = new RoutingService();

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

let instanceWrites: Promise<unknown> = Promise.resolve();

/** Boards save side by side, so each call waits its turn and reads the settings the last one left. */
function createMissingAgentsInstances(
  ...call: Parameters<typeof writeMissingAgentsInstances>
): Promise<void> {
  const run = instanceWrites.then(() => writeMissingAgentsInstances(...call));
  instanceWrites = run.catch(() => undefined);
  return run;
}

async function writeMissingAgentsInstances(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  bases: ReadonlyArray<{ readonly instanceId: string; readonly driver: string }>,
) {
  // Before the settings load nothing is known missing; the orchestrator's launch makes its own copy.
  const missing = () => {
    const settings = registry.get(engineSettingsAtom);
    return settings === null
      ? []
      : bases.filter(
          (base) => !Object.hasOwn(settings.providerInstances, agentsInstanceId(base.instanceId)),
        );
  };
  if (missing().length === 0) return;
  const pstack = await engineBridge.ensurePstack();
  if (!pstack.ok) throw new Error(`pstack not loaded: ${pstack.reason}`);
  markPstackReady(registry, pstack.commit);
  const { run } = boardEngine(registry, environmentId);
  for (const base of missing()) {
    const { mutation } = planAgentsInstance({
      providerInstances: registry.get(engineSettingsAtom)?.providerInstances ?? {},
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
  livePricing: LivePricingSnapshot | null = null,
): Promise<void> {
  const { files } = boardEngine(registry, project.environmentId);
  const read = await readBoard(files, project.workspaceRoot, folder);
  const savedLocal = await localState.read();
  const local = savedLocal.roleDefaults;
  // A board with no copy yet takes this client's picks, so one client's picks reach every client.
  const needsDefaults = read.roleDefaults === undefined && Object.keys(local).length > 0;
  const needsAutoDefault = read.autoRoutingDefault === undefined && savedLocal.autoRouting;
  const board =
    needsDefaults || needsAutoDefault
      ? await updateBoard(unattended(files), project.workspaceRoot, folder, {
          ...(needsDefaults ? { roleDefaults: local } : {}),
          ...(needsAutoDefault ? { autoRoutingDefault: savedLocal.autoRouting } : {}),
        })
      : read;
  // An unattended write can be skipped, so the file says what the board now holds.
  if (board !== read) void reloadBoard(registry, project, folder).catch(() => undefined);
  const providers = registry.get(engineProvidersAtom);
  const baseContext = contextFor(registry, project.environmentId, board.orchestratorThreadId);
  const context = boardInstanceId === undefined ? baseContext : { ...baseContext, boardInstanceId };

  let markdown: string;
  let used: ReadonlySet<string>;
  const supervisors = board.supervisors === true;
  const boardRoles = rolesForBoard(ROLES, supervisors);
  if (!effectiveAutoRouting(board, savedLocal.autoRouting)) {
    const resolved = resolveRoles(
      boardRoles,
      { board: board.roleTargets, allBoards: board.roleDefaults },
      context,
    );
    used = new Set(
      resolved.flatMap((role) =>
        role.target.providerInstanceId === undefined ? [] : [role.target.providerInstanceId],
      ),
    );
    markdown = registryText(resolved, cloudSettings(board).preferCloud, supervisors);
  } else {
    const [ticketsText, preferencesMd, cachedPricing] = await Promise.all([
      nullIfTooLarge(files.read(project.workspaceRoot, `${BOARDS_DIR}/${folder}/tickets.json`)),
      files.read(project.workspaceRoot, `${BOARDS_DIR}/${folder}/preferences.md`),
      livePricing === null
        ? engineBridge.openRouterCache.refresh(false).catch(() => null)
        : Promise.resolve(livePricing),
    ]);
    const parsedTickets = ticketsText === null ? null : parseTickets(ticketsText);
    const tickets =
      parsedTickets !== null && parsedTickets._tag === "Success" ? parsedTickets.success : [];
    const routed = routingService.resolveBoard({
      board: {
        ...board,
        autoRoutingDefault: board.autoRoutingDefault ?? savedLocal.autoRouting,
      },
      roles: boardRoles,
      context,
      providers,
      tickets,
      preferencesMd,
      livePricing: cachedPricing,
    });
    used = routed.usedInstanceIds;
    markdown = routed.registryMarkdown;
  }

  await createMissingAgentsInstances(
    registry,
    project.environmentId,
    context.instances.filter((instance) => used.has(agentsInstanceId(instance.instanceId))),
  );
  await writeRegistry(files, project.workspaceRoot, folder, markdown);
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
  const problem = roleTargetProblem(role, target, context);
  if (problem !== null) return problem;
  try {
    await saveBoardChange(registry, project, folder, (board) =>
      withRoleTarget(board, role, target),
    );
    await writeBoardRegistry(registry, project, folder);
    return null;
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  }
}

/** Boards an all-boards change saves at once. */
const SAVE_BATCH = 4;

/**
 * Makes one change on every board of every open project, archived ones too, and rewrites the
 * registry of each unarchived board. It shows at once. Resolves to a line per failed board, in
 * the boards' order, or null.
 */
export async function saveEveryBoard(
  registry: AtomRegistry.AtomRegistry,
  apply: (board: Board) => Board,
  livePricing: LivePricingSnapshot | null = null,
): Promise<string | null> {
  const projects = registry
    .get(environmentProjects.projectsAtom)
    .filter((project) => project.archivedAt == null)
    .map((project) => ({
      project,
      takeBack: showPending(registry, project.id, { folder: null, apply }),
    }));
  const lines: string[] = [];
  for (const { project, takeBack } of projects) {
    try {
      const boards = await listBoards(
        boardEngine(registry, project.environmentId).files,
        project.workspaceRoot,
      );
      const failures = await inBatches(boards, SAVE_BATCH, async (listed) => {
        if (!listed.ok) return [];
        try {
          await saveBoardChange(registry, project, listed.folder, apply);
          if (!listed.board.archived) {
            await writeBoardRegistry(registry, project, listed.folder, undefined, livePricing);
          }
          return [];
        } catch (failure) {
          return [
            `${project.title} / ${listed.board.name}: ${failure instanceof Error ? failure.message : String(failure)}`,
          ];
        }
      });
      lines.push(...failures.flat());
    } catch (failure) {
      lines.push(
        `${project.title}: ${failure instanceof Error ? failure.message : String(failure)}`,
      );
    } finally {
      takeBack();
    }
  }
  return lines.length === 0 ? null : lines.join("\n");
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
  // A board with no copy yet starts from this client's picks.
  return saveEveryBoard(registry, (board) => ({
    ...board,
    roleDefaults: withPick(board.roleDefaults ?? saved, role, target),
  }));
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
