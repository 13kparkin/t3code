import { getProviderSkillsForSlashMenu } from "@t3tools/client-runtime/providerSkills";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { parseAgentSkills } from "../chat/agentSkills";
import { engineBridge } from "../connection/bridge";
import { buildersMessage, effectiveAutoRouting } from "../domain/board";
import {
  pickTemplate,
  type ReviewTemplate,
  type ReviewTemplateSaveInput,
  SHIPPED_TEMPLATES,
  templateChangeMessage,
  withTemplate,
} from "../domain/reviewTemplate";
import type { LivePricingSnapshot } from "../domain/routingCatalog";
import {
  type AnySettingChangeWrite,
  isRejectedSettingWrite,
  settingOwner,
  validateSettingChange,
} from "../domain/settingChange";
import { DEFAULT_TICKET_SKILL } from "../domain/ticketSkill";
import { routingWatch } from "../routing";
import { failureText } from "../settings/failureText";
import {
  buildEngineValidationContext,
  enginePatchForSetting,
  isEngineSettingWrite,
} from "../settings/settingChangeEngine";
import {
  changeAutoRouting,
  listBoards,
  projectSkillNames,
  readBoard,
  resolveSettingRequest,
  retargetReviewTemplate,
  updateBoard,
} from "../store/boardFiles";
import { syncProjectReviewTemplates } from "../store/projectReviewTemplates";
import { localState } from "../store/localState";
import {
  applySettingChangeRequests,
  boardMutationForSetting,
  buildSettingValidationContext,
  changeAutoRoutingDefaults,
  roleTargetFromSetting,
} from "../store/settingRequests";
import { changeUpdatePrefs } from "../updates/updatesAtoms";
import { limitsCommand } from "../usage/limitsCommand";
import { refreshLimits } from "../usage/refreshLimits";
import { runOnePerKey } from "../worktrees/mergeCleanup";
import { boardEngine, projectBoardsAtom } from "./boards";
import { saveDefaultOrchestrator } from "./defaultOrchestrator";
import { engineEnvironmentIdAtom, environmentProjects, environmentSnapshotAtom } from "./projects";
import {
  activeBoardsAtom,
  autoRoutingDefault,
  roleContext,
  saveRoleDefault,
  writeBoardRegistry,
} from "./roleTargets";
import { engineProvidersAtom, engineSettingsAtom, serverEnvironment } from "./server";

type RoutingProject = Pick<EnvironmentProject, "id" | "environmentId" | "workspaceRoot">;

async function knownTemplatesAndSkills(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  workspaceRoot: string,
): Promise<{
  readonly knownReviewTemplates: ReadonlyArray<string>;
  readonly existingCustomTemplates: ReadonlyArray<ReviewTemplate>;
  readonly knownTemplateSkills: ReadonlyArray<string>;
  readonly knownTicketSkills: ReadonlyArray<string>;
}> {
  const local = await localState.read();
  const knownReviewTemplates = [
    ...SHIPPED_TEMPLATES.map((template) => template.name),
    ...local.reviewTemplates.map((template) => template.name),
  ];
  const providers = registry.get(serverEnvironment.configValueAtom(environmentId))?.providers ?? [];
  const claudeSkills = getProviderSkillsForSlashMenu(
    providers
      .filter((provider) => provider.driver === "claudeAgent")
      .flatMap((provider) => provider.skills),
    true,
  ).flatMap((skill) =>
    skill.name.startsWith("pstack-t3:")
      ? [skill.name, skill.name.slice("pstack-t3:".length)]
      : [skill.name],
  );
  const listedAgents = parseAgentSkills(
    await engineBridge.listAgentSkills(workspaceRoot).catch(() => ""),
  ).map((skill) => skill.name);
  const projectSkills = await projectSkillNames(
    boardEngine(registry, environmentId).files,
    workspaceRoot,
  ).catch(() => []);
  const knownTemplateSkills = [...new Set([...claudeSkills, ...listedAgents, ...projectSkills])];
  const knownTicketSkills = [...new Set([DEFAULT_TICKET_SKILL, ...knownTemplateSkills])];
  return {
    knownReviewTemplates,
    existingCustomTemplates: local.reviewTemplates,
    knownTemplateSkills,
    knownTicketSkills,
  };
}

export async function saveBoardAutoRouting(
  registry: AtomRegistry.AtomRegistry,
  project: RoutingProject,
  folder: string,
  enabled: boolean | null,
  livePricing: LivePricingSnapshot | null = null,
): Promise<string | null> {
  const { files } = boardEngine(registry, project.environmentId);
  try {
    await changeAutoRouting(files, project.workspaceRoot, folder, enabled);
    await writeBoardRegistry(registry, project, folder, undefined, livePricing);
    return null;
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  } finally {
    registry.refresh(projectBoardsAtom(project.id));
  }
}

export async function saveAllBoardsAutoRouting(
  registry: AtomRegistry.AtomRegistry,
  enabled: boolean,
  livePricing: LivePricingSnapshot | null = null,
): Promise<string | null> {
  try {
    await autoRoutingDefault.change(registry, () => enabled);
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  }
  const failures: string[] = [];
  for (const project of registry.get(environmentProjects.projectsAtom)) {
    if (project.archivedAt != null) continue;
    try {
      const files = boardEngine(registry, project.environmentId).files;
      for (const board of await changeAutoRoutingDefaults(files, project.workspaceRoot, enabled)) {
        await writeBoardRegistry(registry, project, board.folder, undefined, livePricing).catch(
          (failure) =>
            failures.push(
              `${project.title} / ${board.name}: ${failure instanceof Error ? failure.message : String(failure)}`,
            ),
        );
      }
    } catch (failure) {
      failures.push(
        `${project.title}: ${failure instanceof Error ? failure.message : String(failure)}`,
      );
    } finally {
      registry.refresh(projectBoardsAtom(project.id));
    }
  }
  return failures.length === 0 ? null : failures.join("\n");
}

export function runSettingChangeRequests(
  registry: AtomRegistry.AtomRegistry,
  project: RoutingProject,
  storeKey: string,
  folder: string,
  forYou: string,
  livePricing: LivePricingSnapshot | null = null,
): void {
  runOnePerKey(`setting-changes:${storeKey}`, async () => {
    const boards = registry.get(projectBoardsAtom(project.id));
    if (boards.status !== "ready") return;
    const listed = boards.boards.find((entry) => entry.ok && entry.folder === folder);
    const held = listed?.ok === true ? listed.board : null;
    const {
      knownReviewTemplates,
      existingCustomTemplates,
      knownTemplateSkills,
      knownTicketSkills,
    } = await knownTemplatesAndSkills(registry, project.environmentId, project.workspaceRoot);
    const providers = registry.get(engineProvidersAtom);
    const engineContext = buildEngineValidationContext(
      registry.get(engineSettingsAtom),
      providers,
      project.id,
    );
    const outcome = await applySettingChangeRequests({
      files: boardEngine(registry, project.environmentId).files,
      cwd: project.workspaceRoot,
      folder,
      boardKey: storeKey,
      roleContext: roleContext(
        providers,
        registry.get(environmentSnapshotAtom(project.environmentId))?.threads,
        held?.orchestratorThreadId ?? null,
      ),
      knownReviewTemplates,
      existingCustomTemplates,
      knownTemplateSkills,
      knownTicketSkills,
      ...engineContext,
      forYou,
      held,
    });
    if (!outcome.changed) return;
    try {
      if (outcome.registryDirty) {
        await writeBoardRegistry(registry, project, folder, undefined, livePricing);
      }
    } finally {
      registry.refresh(projectBoardsAtom(project.id));
    }
  });
}

export interface ApprovedSettingOutcome {
  readonly summary: string;
  readonly followUpNote?: string;
}

export async function applyApprovedSettingChange(params: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly environmentId: EnvironmentId;
  readonly projectId: string;
  readonly folder: string;
  readonly itemId: string;
  readonly write: AnySettingChangeWrite;
  readonly livePricing?: LivePricingSnapshot | null;
  readonly onTicketSkill?: (
    next: { readonly name: string; readonly projectSkill: boolean } | null,
  ) => Promise<string | null>;
  readonly onReviewTemplateSave?: (
    input: ReviewTemplateSaveInput,
    knownSkills: ReadonlyArray<string>,
  ) => Promise<string | null>;
  readonly onReviewTemplateDelete?: (name: string) => Promise<string | null>;
}): Promise<ApprovedSettingOutcome> {
  const { registry, environmentId, projectId, folder, itemId, write } = params;
  const livePricing = params.livePricing ?? null;
  const project = registry
    .get(environmentProjects.projectsAtom)
    .find((entry) => entry.id === projectId);
  if (project === undefined) throw new Error("Project is no longer open.");
  const { files } = boardEngine(registry, environmentId);
  const board = await readBoard(files, project.workspaceRoot, folder);

  if (board.settingRequests !== undefined && Object.hasOwn(board.settingRequests, itemId)) {
    return { summary: board.settingRequests[itemId] ?? "" };
  }

  const providers = registry.get(engineProvidersAtom);
  const settings = registry.get(engineSettingsAtom);
  const context = roleContext(
    providers,
    registry.get(environmentSnapshotAtom(environmentId))?.threads,
    board.orchestratorThreadId,
  );
  const { knownReviewTemplates, existingCustomTemplates, knownTemplateSkills, knownTicketSkills } =
    await knownTemplatesAndSkills(registry, environmentId, project.workspaceRoot);
  const engineContext = buildEngineValidationContext(settings, providers, project.id);
  const validation = validateSettingChange(
    write,
    buildSettingValidationContext({
      roleContext: context,
      knownReviewTemplates,
      existingCustomTemplates,
      knownTemplateSkills,
      knownTicketSkills,
      ...engineContext,
    }),
  );
  if (!validation.ok || isRejectedSettingWrite(write)) {
    const reason = validation.ok ? "forbidden" : validation.reason;
    const summary = `Rejected: ${reason}`;
    await resolveSettingRequest(files, project.workspaceRoot, folder, itemId, summary, null);
    registry.refresh(projectBoardsAtom(projectId));
    throw new Error(reason);
  }

  const validated = validation.write;
  const summary = `Applied: ${validation.summary}`;
  const owner = settingOwner(validated);

  if (owner === "board" && validated.scope === "board") {
    const mutate = boardMutationForSetting(validated);
    await resolveSettingRequest(files, project.workspaceRoot, folder, itemId, summary, mutate);
    const updated = await readBoard(files, project.workspaceRoot, folder);
    if (
      validated.key === "preferCloud" ||
      validated.key === "roleTarget" ||
      validated.key === "autoRouting"
    ) {
      await writeBoardRegistry(registry, project, folder, undefined, livePricing);
    }
    registry.refresh(projectBoardsAtom(projectId));
    let followUpNote: string | undefined;
    if (
      validated.key === "builderCap" ||
      validated.key === "preferCloud" ||
      validated.key === "cloudBuilderCap" ||
      validated.key === "antigravityProject"
    ) {
      followUpNote = buildersMessage(updated);
    } else if (validated.key === "reviewTemplate") {
      const template = pickTemplate(
        updated.reviewTemplate,
        (await localState.read()).reviewTemplates,
      );
      followUpNote = templateChangeMessage(template);
    }
    return { summary, ...(followUpNote === undefined ? {} : { followUpNote }) };
  }

  if (owner === "engine" && isEngineSettingWrite(validated)) {
    if (settings === null) {
      throw new Error("The engine's settings have not loaded yet.");
    }
    const patch = enginePatchForSetting(
      validated,
      settings,
      { id: project.id, scripts: project.scripts },
      providers,
    );
    if (Result.isFailure(patch)) {
      const rejected = `Rejected: ${patch.failure}`;
      await resolveSettingRequest(files, project.workspaceRoot, folder, itemId, rejected, null);
      registry.refresh(projectBoardsAtom(projectId));
      throw new Error(patch.failure);
    }
    const result = await runAtomCommand(
      registry,
      serverEnvironment.updateSettings,
      { environmentId, input: patch.success },
      { reportFailure: false },
    );
    if (result._tag === "Failure") {
      const message = failureText(result);
      const rejected = `Rejected: ${message}`;
      await resolveSettingRequest(files, project.workspaceRoot, folder, itemId, rejected, null);
      registry.refresh(projectBoardsAtom(projectId));
      throw new Error(message);
    }
    await resolveSettingRequest(files, project.workspaceRoot, folder, itemId, summary, null);
    registry.refresh(projectBoardsAtom(projectId));
    return { summary };
  }

  let failure: string | null = null;
  if (validated.key === "autoRoutingDefault") {
    failure = await saveAllBoardsAutoRouting(registry, validated.value, livePricing);
  } else if (validated.key === "roleDefault") {
    failure = await saveRoleDefault(
      registry,
      validated.value.role,
      roleTargetFromSetting(validated.value),
      context,
    );
  } else if (validated.key === "defaultOrchestrator") {
    await saveDefaultOrchestrator(registry, validated.value);
  } else if (validated.key === "ticketSkill") {
    if (params.onTicketSkill !== undefined) {
      failure = await params.onTicketSkill(validated.value);
    } else {
      await localState.update((state) => ({ ...state, ticketSkill: validated.value }));
      for (const entry of registry.get(environmentProjects.projectsAtom)) {
        const entryFiles = boardEngine(registry, entry.environmentId).files;
        for (const listed of await listBoards(entryFiles, entry.workspaceRoot, false)) {
          if (!listed.ok) continue;
          await updateBoard(entryFiles, entry.workspaceRoot, listed.folder, {
            ticketSkill: validated.value ?? undefined,
          });
        }
        registry.refresh(projectBoardsAtom(entry.id));
      }
    }
  } else if (validated.key === "reviewTemplateSave") {
    if (params.onReviewTemplateSave !== undefined) {
      failure = await params.onReviewTemplateSave(validated.value, knownTemplateSkills);
    } else {
      const replaces = validated.value.replaces ?? null;
      const updatedTemplates = withTemplate(
        existingCustomTemplates,
        replaces,
        validated.value.template,
      );
      await localState.update((state) => ({ ...state, reviewTemplates: updatedTemplates }));
      for (const entry of registry.get(environmentProjects.projectsAtom)) {
        const entryFiles = boardEngine(registry, entry.environmentId).files;
        await syncProjectReviewTemplates(entryFiles, entry.workspaceRoot, updatedTemplates).catch(
          () => undefined,
        );
        if (replaces !== null) {
          await retargetReviewTemplate(
            entryFiles,
            entry.workspaceRoot,
            replaces,
            validated.value.template.name,
          );
        }
        registry.refresh(projectBoardsAtom(entry.id));
      }
    }
  } else if (validated.key === "reviewTemplateDelete") {
    if (params.onReviewTemplateDelete !== undefined) {
      failure = await params.onReviewTemplateDelete(validated.value.name);
    } else {
      const updatedTemplates = existingCustomTemplates.filter(
        (entry) => entry.name !== validated.value.name,
      );
      await localState.update((state) => ({ ...state, reviewTemplates: updatedTemplates }));
      for (const entry of registry.get(environmentProjects.projectsAtom)) {
        const entryFiles = boardEngine(registry, entry.environmentId).files;
        await syncProjectReviewTemplates(entryFiles, entry.workspaceRoot, updatedTemplates).catch(
          () => undefined,
        );
        await retargetReviewTemplate(
          entryFiles,
          entry.workspaceRoot,
          validated.value.name,
          undefined,
        );
        registry.refresh(projectBoardsAtom(entry.id));
      }
    }
  } else if (validated.key === "autoUpdate") {
    await changeUpdatePrefs(registry, (prefs) => ({
      ...prefs,
      autoUpdate: {
        engine: validated.value.engine ?? prefs.autoUpdate.engine,
        providers: validated.value.providers ?? prefs.autoUpdate.providers,
      },
    }));
  } else if (validated.key === "appPrereleases") {
    await changeUpdatePrefs(registry, (prefs) => ({
      ...prefs,
      appPrereleases: validated.value,
    }));
  }

  const finalSummary = failure === null ? summary : `Rejected: ${failure}`;
  await resolveSettingRequest(files, project.workspaceRoot, folder, itemId, finalSummary, null);
  registry.refresh(projectBoardsAtom(projectId));
  if (failure !== null) throw new Error(failure);
  return { summary: finalSummary };
}

/**
 * Cached OpenRouter pricing snapshot. Remains null and makes zero network requests
 * while automatic routing is off on every active board.
 */
export const liveCatalogAtom = Atom.make<LivePricingSnapshot | null>((get) => {
  const boards = get(activeBoardsAtom);
  const anyAutoOn = boards.some(({ listed }) => effectiveAutoRouting(listed.board));
  if (!anyAutoOn) return null;
  void engineBridge.openRouterCache.refresh(false).then(
    (snapshot) => {
      if (snapshot !== null) get.setSelf(snapshot);
    },
    () => undefined,
  );
  return Option.getOrElse(get.self<LivePricingSnapshot | null>(), () => null);
}).pipe(Atom.keepAlive, Atom.withLabel("live-routing-catalog"));

const WAKE_JITTER_MS = 5_000 + Math.floor(Math.random() * 25_000);
const MAX_WAKE_DELAY_MS = 60 * 60_000;

/**
 * Rewrites `roles/registry.md` for active boards with automatic routing on when
 * a window bucket, availability, sign-in, held model, or pricing timestamp changes.
 * While such a board is open, it also wakes when a used-up window resets or a hold ends.
 */
export const routingPaceWatcherAtom = Atom.make((get) => {
  const providers = get(engineProvidersAtom);
  const environmentId = get(engineEnvironmentIdAtom);
  const boards = get(activeBoardsAtom);
  const livePricing = get(liveCatalogAtom);
  const autoBoards = boards.filter(({ listed }) => effectiveAutoRouting(listed.board));
  const threads =
    environmentId === null || autoBoards.length === 0
      ? []
      : (get(environmentSnapshotAtom(environmentId))?.threads ?? []);
  const nowMs = Date.now();
  const watch = routingWatch(providers, threads, nowMs, WAKE_JITTER_MS);
  const fingerprint = `${watch.fingerprint}#${livePricing?.fetchedAt ?? ""}`;
  const previous = Option.getOrNull(get.self<string>());
  if (previous !== null && previous !== fingerprint && environmentId !== null) {
    for (const { project, listed } of autoBoards) {
      runOnePerKey(`routing-pace:${project.id}/${listed.folder}`, () =>
        writeBoardRegistry(get.registry, project, listed.folder, undefined, livePricing),
      );
    }
  }
  if (environmentId === null || autoBoards.length === 0 || watch.wakeAtMs === null) {
    return fingerprint;
  }
  const registry = get.registry;
  const delayMs = watch.wakeAtMs + WAKE_JITTER_MS - nowMs;
  const timer = setTimeout(
    () => {
      if (watch.staleReset && delayMs <= MAX_WAKE_DELAY_MS) {
        void refreshLimits(environmentId, limitsCommand(registry, true), true);
      }
      get.refreshSelf();
    },
    Math.min(Math.max(delayMs, 1_000), MAX_WAKE_DELAY_MS),
  );
  get.addFinalizer(() => clearTimeout(timer));
  return fingerprint;
}).pipe(Atom.withLabel("routing-pace-watcher"));
