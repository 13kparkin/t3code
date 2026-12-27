import {
  BOARD_FILE,
  type Board,
  BOARDS_DIR,
  buildersMessage,
  effectiveAutoRouting,
  normalizeAntigravityProject,
  parseBoard,
  type RoleOverride,
  serializeBoard,
  withAntigravityProject,
  withRoleTarget,
} from "@agent-board/app/domain/board";
import {
  isReviewTemplateOff,
  pickTemplate,
  REVIEW_TEMPLATE_OFF,
  type ReviewTemplate,
  SHIPPED_TEMPLATES,
  SYSTEM_TEMPLATE,
  templateChangeMessage,
} from "@agent-board/app/domain/reviewTemplate";
import { REGISTRY_FILE } from "@agent-board/app/domain/roleRegistry";
import {
  type AnySettingChangeWrite,
  applyBoardSettingChange,
  decodeAllowedSettingWrite,
  isRejectedSettingWrite,
  roleTargetFromSetting,
  settingTrustTier,
  validateSettingChange,
} from "@agent-board/app/domain/settingChange";
import { nullIfTooLarge } from "@agent-board/app/domain/storeRead";
import { parseTickets } from "@agent-board/app/domain/ticket";
import {
  boardRegistryText,
  instanceTargetProblem,
  parseRegistryDescriptions,
  type RoleContext,
  rolesWithDescriptions,
  roleTargetProblem,
} from "@agent-board/app/orchestrator/boardRoles";
import { RoutingService } from "@agent-board/app/routing";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { ServerProvider, ServerSettings } from "@t3tools/contracts";
import * as Result from "effect/Result";
import type { AtomRegistry } from "effect/reactivity";

import { boardListAtom } from "../../board/files";
import { engineFiles, writeEngineFile } from "../../connection/engine";
import { forYouEngine } from "../../state/threads";
import {
  missingAgentsInstanceProblem,
  missingRoleDefaultsWarning,
  serializePerBoard,
} from "./roleWriteRules";

export { missingAgentsInstanceProblem, missingRoleDefaultsWarning, serializePerBoard };

export function saveBoardRole(
  registry: AtomRegistry.AtomRegistry,
  boardRef: { readonly project: EnvironmentProject; readonly folder: string },
  role: string,
  target: RoleOverride | null,
  context: RoleContext,
  settings: ServerSettings,
  providers: ReadonlyArray<ServerProvider> = [],
): Promise<string | null> {
  const boardKey = `${boardRef.project.environmentId}:${boardRef.project.id}/${boardRef.folder}`;
  return serializePerBoard(boardKey, async () => {
    const problem = roleTargetProblem(role, target, context);
    if (problem !== null) return problem;
    const missingCopy = missingAgentsInstanceProblem(target, context, settings);
    if (missingCopy !== null) return missingCopy;

    const { environmentId, workspaceRoot } = boardRef.project;
    const boardPath = `${BOARDS_DIR}/${boardRef.folder}/${BOARD_FILE}`;
    const files = engineFiles(registry, environmentId);
    const rawBoard = await files.read(workspaceRoot, boardPath);
    if (rawBoard === null) return "Could not read board.json.";
    const parsed = parseBoard(rawBoard);
    if (Result.isFailure(parsed)) return parsed.failure.message;
    const updatedBoard = withRoleTarget(parsed.success, role, target);
    await writeEngineFile(registry, environmentId, {
      cwd: workspaceRoot,
      relativePath: boardPath,
      contents: serializeBoard(updatedBoard),
    });

    await renderAndWriteRegistry(registry, boardRef, updatedBoard, context, providers);
    registry.refresh(boardListAtom);
    return null;
  });
}

const routingService = new RoutingService();

async function renderAndWriteRegistry(
  registry: AtomRegistry.AtomRegistry,
  boardRef: { readonly project: EnvironmentProject; readonly folder: string },
  updatedBoard: Board,
  context: RoleContext,
  providers: ReadonlyArray<ServerProvider>,
) {
  const { environmentId, workspaceRoot } = boardRef.project;
  const registryPath = `${BOARDS_DIR}/${boardRef.folder}/roles/${REGISTRY_FILE}`;
  const files = engineFiles(registry, environmentId);
  const existingRegistry = await files.read(workspaceRoot, registryPath);
  const roles = rolesWithDescriptions(parseRegistryDescriptions(existingRegistry));

  let nextRegistry: string;
  if (!effectiveAutoRouting(updatedBoard)) {
    nextRegistry = boardRegistryText(updatedBoard, context, roles);
  } else {
    const [ticketsText, preferencesMd] = await Promise.all([
      nullIfTooLarge(files.read(workspaceRoot, `${BOARDS_DIR}/${boardRef.folder}/tickets.json`)),
      files.read(workspaceRoot, `${BOARDS_DIR}/${boardRef.folder}/preferences.md`),
    ]);
    const parsedTickets = ticketsText === null ? null : parseTickets(ticketsText);
    const tickets =
      parsedTickets !== null && Result.isSuccess(parsedTickets) ? parsedTickets.success : [];
    nextRegistry = routingService.resolveBoard({
      board: updatedBoard,
      roles,
      context,
      providers,
      tickets,
      preferencesMd,
      livePricing: null,
    }).registryMarkdown;
  }

  if (existingRegistry !== nextRegistry) {
    await writeEngineFile(registry, environmentId, {
      cwd: workspaceRoot,
      relativePath: registryPath,
      contents: nextRegistry,
    });
  }
}

export function saveBoardAutoRouting(
  registry: AtomRegistry.AtomRegistry,
  boardRef: { readonly project: EnvironmentProject; readonly folder: string },
  enabled: boolean | null,
  context: RoleContext,
  providers: ReadonlyArray<ServerProvider>,
): Promise<string | null> {
  const boardKey = `${boardRef.project.environmentId}:${boardRef.project.id}/${boardRef.folder}`;
  return serializePerBoard(boardKey, async () => {
    const { environmentId, workspaceRoot } = boardRef.project;
    const boardPath = `${BOARDS_DIR}/${boardRef.folder}/${BOARD_FILE}`;
    const files = engineFiles(registry, environmentId);
    const rawBoard = await files.read(workspaceRoot, boardPath);
    if (rawBoard === null) return "Could not read board.json.";
    const parsed = parseBoard(rawBoard);
    if (Result.isFailure(parsed)) return parsed.failure.message;
    const updatedBoard: Board =
      enabled === null
        ? (() => {
            const { autoRouting: _cleared, ...rest } = parsed.success;
            return rest;
          })()
        : { ...parsed.success, autoRouting: enabled };
    await writeEngineFile(registry, environmentId, {
      cwd: workspaceRoot,
      relativePath: boardPath,
      contents: serializeBoard(updatedBoard),
    });
    await renderAndWriteRegistry(registry, boardRef, updatedBoard, context, providers);
    registry.refresh(boardListAtom);
    return null;
  });
}

export function saveBoardAntigravityProject(
  registry: AtomRegistry.AtomRegistry,
  boardRef: { readonly project: EnvironmentProject; readonly folder: string },
  raw: string | null,
): Promise<string | null> {
  const boardKey = `${boardRef.project.environmentId}:${boardRef.project.id}/${boardRef.folder}`;
  return serializePerBoard(boardKey, async () => {
    const normalized = normalizeAntigravityProject(raw);
    if (Result.isFailure(normalized)) return normalized.failure;
    const { environmentId, workspaceRoot } = boardRef.project;
    const boardPath = `${BOARDS_DIR}/${boardRef.folder}/${BOARD_FILE}`;
    const files = engineFiles(registry, environmentId);
    const rawBoard = await files.read(workspaceRoot, boardPath);
    if (rawBoard === null) return "Could not read board.json.";
    const parsed = parseBoard(rawBoard);
    if (Result.isFailure(parsed)) return parsed.failure.message;
    const updatedBoard = withAntigravityProject(parsed.success, normalized.success);
    await writeEngineFile(registry, environmentId, {
      cwd: workspaceRoot,
      relativePath: boardPath,
      contents: serializeBoard(updatedBoard),
    });
    registry.refresh(boardListAtom);
    if (updatedBoard.orchestratorThreadId === null) return null;
    try {
      const told = await forYouEngine(
        registry,
        environmentId,
        updatedBoard.orchestratorThreadId,
      ).message(async () => buildersMessage(updatedBoard));
      return told === null ? null : `Saved, but the orchestrator was not told: ${told}`;
    } catch (failure) {
      return `Saved, but the orchestrator was not told: ${failure instanceof Error ? failure.message : String(failure)}`;
    }
  });
}

export function saveBoardReviewTemplate(
  registry: AtomRegistry.AtomRegistry,
  boardRef: { readonly project: EnvironmentProject; readonly folder: string },
  nextName: string | undefined,
  customTemplates: ReadonlyArray<ReviewTemplate> = [],
): Promise<string | null> {
  const boardKey = `${boardRef.project.environmentId}:${boardRef.project.id}/${boardRef.folder}`;
  return serializePerBoard(boardKey, async () => {
    const { environmentId, workspaceRoot } = boardRef.project;
    const boardPath = `${BOARDS_DIR}/${boardRef.folder}/${BOARD_FILE}`;
    const files = engineFiles(registry, environmentId);
    const rawBoard = await files.read(workspaceRoot, boardPath);
    if (rawBoard === null) return "Could not read board.json.";
    const parsed = parseBoard(rawBoard);
    if (Result.isFailure(parsed)) return parsed.failure.message;
    const canonical =
      nextName === undefined || nextName === SYSTEM_TEMPLATE.name
        ? undefined
        : isReviewTemplateOff(nextName)
          ? REVIEW_TEMPLATE_OFF
          : nextName;
    const { reviewTemplate: _prev, ...rest } = parsed.success;
    const updatedBoard: Board =
      canonical === undefined ? rest : { ...rest, reviewTemplate: canonical };
    await writeEngineFile(registry, environmentId, {
      cwd: workspaceRoot,
      relativePath: boardPath,
      contents: serializeBoard(updatedBoard),
    });
    registry.refresh(boardListAtom);
    if (updatedBoard.orchestratorThreadId === null) return null;
    const picked = pickTemplate(updatedBoard.reviewTemplate, customTemplates);
    try {
      const told = await forYouEngine(
        registry,
        environmentId,
        updatedBoard.orchestratorThreadId,
      ).message(async () => templateChangeMessage(picked));
      return told === null ? null : `Saved, but the orchestrator was not told: ${told}`;
    } catch (failure) {
      return `Saved, but the orchestrator was not told: ${failure instanceof Error ? failure.message : String(failure)}`;
    }
  });
}

const SHIPPED_TEMPLATE_NAMES = SHIPPED_TEMPLATES.map((template) => template.name);

export function applyBoardSettingFromPhone(
  registry: AtomRegistry.AtomRegistry,
  boardRef: { readonly project: EnvironmentProject; readonly folder: string },
  itemId: string,
  write: AnySettingChangeWrite,
  context: RoleContext,
  providers: ReadonlyArray<ServerProvider>,
): Promise<string> {
  const boardKey = `${boardRef.project.environmentId}:${boardRef.project.id}/${boardRef.folder}`;
  return serializePerBoard(boardKey, async () => {
    const { environmentId, workspaceRoot } = boardRef.project;
    const boardPath = `${BOARDS_DIR}/${boardRef.folder}/${BOARD_FILE}`;
    const files = engineFiles(registry, environmentId);
    const rawBoard = await files.read(workspaceRoot, boardPath);
    if (rawBoard === null) throw new Error("Could not read board.json.");
    const parsed = parseBoard(rawBoard);
    if (Result.isFailure(parsed)) throw new Error(parsed.failure.message);
    const existingRequests = parsed.success.settingRequests;
    if (existingRequests !== undefined && Object.hasOwn(existingRequests, itemId)) {
      return existingRequests[itemId] ?? "";
    }

    const reject = async (reason: string): Promise<never> => {
      const summary = `Rejected: ${reason}`;
      await writeEngineFile(registry, environmentId, {
        cwd: workspaceRoot,
        relativePath: boardPath,
        contents: serializeBoard({
          ...parsed.success,
          settingRequests: { ...parsed.success.settingRequests, [itemId]: summary },
        }),
      });
      registry.refresh(boardListAtom);
      throw new Error(reason);
    };

    if (isRejectedSettingWrite(write)) return reject(write.rejectionReason);
    const decoded = decodeAllowedSettingWrite(write);
    if (Result.isFailure(decoded)) return reject("invalid setting change payload");
    const allowed = decoded.success;
    if (allowed.scope !== "board") throw new Error("Approve on desktop (stored in PC settings).");
    if (
      allowed.key === "roleTarget" ||
      allowed.key === "autoRouting" ||
      settingTrustTier(allowed) !== "approve"
    ) {
      throw new Error("Automatic setting changes apply on desktop.");
    }
    if (
      allowed.key === "reviewTemplate" &&
      allowed.value !== null &&
      !SHIPPED_TEMPLATE_NAMES.includes(allowed.value)
    ) {
      throw new Error("Approve custom review templates on desktop.");
    }

    const validation = validateSettingChange(allowed, {
      roleProblem: (role, value) => roleTargetProblem(role, roleTargetFromSetting(value), context),
      orchestratorProblem: (target) =>
        instanceTargetProblem(target.instanceId, target.model, target.effort, context),
      knownReviewTemplates: SHIPPED_TEMPLATE_NAMES,
      knownTicketSkills: [],
      instanceExists: (instanceId) =>
        context.instances.some((instance) => instance.instanceId === instanceId),
    });
    if (!validation.ok) return reject(validation.reason);

    let updated = applyBoardSettingChange(parsed.success, allowed);

    const summary = `Applied: ${validation.summary}`;
    updated = {
      ...updated,
      settingRequests: { ...updated.settingRequests, [itemId]: summary },
    };
    await writeEngineFile(registry, environmentId, {
      cwd: workspaceRoot,
      relativePath: boardPath,
      contents: serializeBoard(updated),
    });
    if (allowed.key === "preferCloud") {
      await renderAndWriteRegistry(registry, boardRef, updated, context, providers);
    }
    registry.refresh(boardListAtom);
    return summary;
  });
}
