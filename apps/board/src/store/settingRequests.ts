import { type Board } from "../domain/board";
import { mergeForYou, type SettingChangeItem } from "../domain/forYou";
import type { ReviewTemplate } from "../domain/reviewTemplate";
import {
  applyBoardSettingChange,
  canApplyAutoChange,
  isRejectedSettingWrite,
  pruneRateWindow,
  roleTargetFromSetting,
  type SettingChangeWrite,
  type SettingValidationContext,
  type TextModelSelectionValue,
  validateSettingChange,
} from "../domain/settingChange";
import {
  instanceTargetProblem,
  type RoleContext,
  roleTargetProblem,
} from "../orchestrator/boardRoles";
import {
  changeAutoRoutingDefault,
  listBoards,
  type ProjectFiles,
  loadBoard,
  resolveSettingRequest,
} from "./boardFiles";

const autoApplyTimestampsByBoard = new Map<string, number[]>();

export function resetSettingRateLimitsForTests(): void {
  autoApplyTimestampsByBoard.clear();
}

export { roleTargetFromSetting };

export function boardMutationForSetting(
  write: SettingChangeWrite,
): ((board: Board) => Board) | null {
  if (write.scope !== "board") return null;
  return (board) => applyBoardSettingChange(board, write);
}

export const openSettingChanges = (
  text: string | null,
  settingRequests: Readonly<Record<string, string>> | undefined,
): ReadonlyArray<SettingChangeItem> =>
  mergeForYou(text, [], {}, settingRequests)
    .cards.flatMap((card) =>
      card.origin === "file" && card.item.kind === "setting_change" && card.item.status === "open"
        ? [card.item]
        : [],
    )
    .toSorted((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));

export function buildSettingValidationContext(params: {
  readonly roleContext: RoleContext;
  readonly knownReviewTemplates: ReadonlyArray<string>;
  readonly existingCustomTemplates?: ReadonlyArray<ReviewTemplate>;
  readonly knownTemplateSkills?: ReadonlyArray<string>;
  readonly machineTemplateSkills?: ReadonlyArray<string>;
  readonly knownTicketSkills: ReadonlyArray<string>;
  readonly textModelProblem?: (target: TextModelSelectionValue) => string | null;
  readonly cleanupEditable?: (scope: "project" | "app") => boolean;
}): SettingValidationContext {
  return {
    roleProblem: (role, value) =>
      roleTargetProblem(role, roleTargetFromSetting(value), params.roleContext),
    orchestratorProblem: (target) =>
      instanceTargetProblem(target.instanceId, target.model, target.effort, params.roleContext),
    ...(params.textModelProblem === undefined ? {} : { textModelProblem: params.textModelProblem }),
    ...(params.cleanupEditable === undefined ? {} : { cleanupEditable: params.cleanupEditable }),
    knownReviewTemplates: params.knownReviewTemplates,
    ...(params.existingCustomTemplates === undefined
      ? {}
      : { existingCustomTemplates: params.existingCustomTemplates }),
    ...(params.knownTemplateSkills === undefined
      ? {}
      : { knownTemplateSkills: params.knownTemplateSkills }),
    ...(params.machineTemplateSkills === undefined
      ? {}
      : { machineTemplateSkills: params.machineTemplateSkills }),
    knownTicketSkills: params.knownTicketSkills,
    instanceExists: (instanceId) =>
      params.roleContext.instances.some((instance) => instance.instanceId === instanceId),
  };
}

export async function changeAutoRoutingDefaults(
  files: ProjectFiles,
  cwd: string,
  enabled: boolean,
): Promise<ReadonlyArray<{ readonly folder: string; readonly name: string }>> {
  const live: Array<{ readonly folder: string; readonly name: string }> = [];
  for (const listed of await listBoards(files, cwd, false)) {
    if (!listed.ok) continue;
    await changeAutoRoutingDefault(files, cwd, listed.folder, enabled);
    if (!listed.board.archived) live.push({ folder: listed.folder, name: listed.board.name });
  }
  return live;
}

export interface SettingApplyOutcome {
  readonly changed: boolean;
  readonly registryDirty: boolean;
}

function isLoadingProviderData(write: SettingChangeWrite, context: RoleContext): boolean {
  if (
    write.key === "defaultOrchestrator" ||
    write.key === "textGenerationModelSelection" ||
    write.key === "sourceControlWriterModelSelection"
  ) {
    if (write.value === null) return false;
    const instanceId = write.value.instanceId;
    const instance = context.instances.find((entry) => entry.instanceId === instanceId);
    return (
      instance?.offered.length === 0 &&
      instance.signIn !== "signed-out" &&
      instance.unavailable === null
    );
  }
  if (write.key !== "roleTarget" && write.key !== "roleDefault") return false;
  if (write.value.model === null) return false;
  const instance = context.instances.find(
    (entry) => entry.instanceId === (write.value.instanceId ?? context.boardInstanceId),
  );
  return (
    instance?.offered.length === 0 &&
    instance.signIn !== "signed-out" &&
    instance.unavailable === null
  );
}

/**
 * Processes open `setting_change` items on a board, deferring while providers load.
 * Rejects invalid or forbidden items immediately, auto-applies Tier 1 within the
 * board rate window, and leaves valid Tier 2 items open for approval.
 */
export async function applySettingChangeRequests(params: {
  readonly files: ProjectFiles;
  readonly cwd: string;
  readonly folder: string;
  readonly boardKey: string;
  readonly roleContext: RoleContext;
  readonly knownReviewTemplates: ReadonlyArray<string>;
  readonly existingCustomTemplates?: ReadonlyArray<ReviewTemplate>;
  readonly knownTemplateSkills?: ReadonlyArray<string>;
  readonly machineTemplateSkills?: ReadonlyArray<string>;
  readonly knownTicketSkills: ReadonlyArray<string>;
  readonly textModelProblem?: (target: TextModelSelectionValue) => string | null;
  readonly cleanupEditable?: (scope: "project" | "app") => boolean;
  readonly forYou: string | null;
  readonly held: Board | null;
  readonly nowMs?: number;
}): Promise<SettingApplyOutcome> {
  const { files, cwd, folder, boardKey, roleContext, forYou, held } = params;
  const nowMs = params.nowMs ?? Date.now();
  const pendingCheck = openSettingChanges(forYou, held?.settingRequests);
  if (held !== null && pendingCheck.length === 0) {
    return { changed: false, registryDirty: false };
  }

  const { board, hasWarnings } = await loadBoard(files, cwd, folder);
  if (hasWarnings) return { changed: false, registryDirty: false };
  const requests = openSettingChanges(forYou, board.settingRequests);
  if (requests.length === 0) return { changed: false, registryDirty: false };

  const validationContext = buildSettingValidationContext({
    roleContext,
    knownReviewTemplates: params.knownReviewTemplates,
    ...(params.existingCustomTemplates === undefined
      ? {}
      : { existingCustomTemplates: params.existingCustomTemplates }),
    ...(params.knownTemplateSkills === undefined
      ? {}
      : { knownTemplateSkills: params.knownTemplateSkills }),
    ...(params.machineTemplateSkills === undefined
      ? {}
      : { machineTemplateSkills: params.machineTemplateSkills }),
    knownTicketSkills: params.knownTicketSkills,
    ...(params.textModelProblem === undefined ? {} : { textModelProblem: params.textModelProblem }),
    ...(params.cleanupEditable === undefined ? {} : { cleanupEditable: params.cleanupEditable }),
  });

  let changed = false;
  let registryDirty = false;
  const allLoading = roleContext.instances.every((instance) => instance.offered.length === 0);

  for (const item of requests) {
    if (!isRejectedSettingWrite(item.write)) {
      if (
        allLoading &&
        (item.write.key === "roleTarget" ||
          item.write.key === "roleDefault" ||
          item.write.key === "defaultOrchestrator" ||
          item.write.key === "ticketSkill" ||
          item.write.key === "reviewTemplateSave" ||
          item.write.key === "textGenerationModelSelection" ||
          item.write.key === "sourceControlWriterModelSelection")
      ) {
        continue;
      }
      if (isLoadingProviderData(item.write, roleContext)) continue;
    }

    const validation = validateSettingChange(item.write, validationContext);
    if (!validation.ok) {
      await resolveSettingRequest(
        files,
        cwd,
        folder,
        item.id,
        `Rejected: ${validation.reason}`,
        null,
      );
      changed = true;
      continue;
    }

    if (validation.tier === "approve") {
      continue;
    }

    const recent = pruneRateWindow(autoApplyTimestampsByBoard.get(boardKey) ?? [], nowMs);
    if (!canApplyAutoChange(recent, nowMs)) {
      await resolveSettingRequest(
        files,
        cwd,
        folder,
        item.id,
        "Rejected: rate limit exceeded (max 5 automatic setting changes per 60s)",
        null,
      );
      changed = true;
      continue;
    }

    const mutate = boardMutationForSetting(validation.write);
    const nonClaudeWarn =
      validation.write.key === "roleTarget" &&
      validation.write.value.instanceId !== undefined &&
      roleContext.drivers[validation.write.value.instanceId] !== "claudeAgent"
        ? ". This agent runs tracker and Linear writes without asking"
        : "";

    await resolveSettingRequest(
      files,
      cwd,
      folder,
      item.id,
      `Applied: ${validation.summary}${nonClaudeWarn}`,
      mutate,
    );
    autoApplyTimestampsByBoard.set(boardKey, [...recent, nowMs]);
    changed = true;
    registryDirty = true;
  }

  return { changed, registryDirty };
}
