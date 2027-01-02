import {
  assertLedgerReadable,
  BOARD_FILE,
  type Board,
  BOARDS_DIR,
  buildersMessage,
  effectiveAutoRouting,
  normalizeAntigravityProject,
  parseBoardForLoad,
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
  isApprovableOnMobile,
  isRejectedSettingWrite,
  roleTargetFromSetting,
  settingOwner,
  settingTrustTier,
  validateSettingChange,
} from "@agent-board/app/domain/settingChange";
import { failureText } from "@agent-board/app/settings/failureText";
import {
  buildEngineValidationContext,
  enginePatchForSetting,
  isEngineSettingWrite,
} from "@agent-board/app/settings/settingChangeEngine";
import { nullIfTooLarge } from "@agent-board/app/domain/storeRead";
import {
  SUPERVISOR_BUNDLE_FILES,
  syncManifestFiles,
} from "@agent-board/app/domain/supervisorAssets";
import * as ExpoCrypto from "expo-crypto";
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
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings } from "@t3tools/contracts/settings";
import * as Result from "effect/Result";
import type { AtomRegistry } from "effect/reactivity";

import { boardListAtom } from "../../board/files";
import { engineFiles, serverEnvironment, writeEngineFile } from "../../connection/engine";
import { forYouEngine } from "../../state/threads";
import { boardQueueKey, serializePerBoard } from "../../board/boardWrites";
import { missingAgentsInstanceProblem, missingRoleDefaultsWarning } from "./roleWriteRules";

export { missingAgentsInstanceProblem, missingRoleDefaultsWarning };

export function saveBoardRole(
  registry: AtomRegistry.AtomRegistry,
  boardRef: { readonly project: EnvironmentProject; readonly folder: string },
  role: string,
  target: RoleOverride | null,
  context: RoleContext,
  settings: ServerSettings,
  providers: ReadonlyArray<ServerProvider> = [],
): Promise<string | null> {
  return serializePerBoard(boardQueueKey(boardRef), async () => {
    const problem = roleTargetProblem(role, target, context);
    if (problem !== null) return problem;
    const missingCopy = missingAgentsInstanceProblem(target, context, settings);
    if (missingCopy !== null) return missingCopy;

    const { environmentId, workspaceRoot } = boardRef.project;
    const boardPath = `${BOARDS_DIR}/${boardRef.folder}/${BOARD_FILE}`;
    const files = engineFiles(registry, environmentId);
    const rawBoard = await files.read(workspaceRoot, boardPath);
    if (rawBoard === null) return "Could not read board.json.";
    const loaded = parseBoardForLoad(rawBoard);
    if (!loaded.ok) return loaded.issue.message;
    const updatedBoard = withRoleTarget(loaded.board, role, target);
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

/** Writes supervisor role and bin files using the same `roles/.app-written.json` manifest rule as desktop. */
export async function syncSupervisorBundle(
  registry: AtomRegistry.AtomRegistry,
  boardRef: { readonly project: EnvironmentProject; readonly folder: string },
): Promise<void> {
  const { environmentId, workspaceRoot } = boardRef.project;
  const files = engineFiles(registry, environmentId);
  await syncManifestFiles({
    dir: `${BOARDS_DIR}/${boardRef.folder}`,
    assets: SUPERVISOR_BUNDLE_FILES,
    read: (relativePath) => files.read(workspaceRoot, relativePath),
    write: (relativePath, contents) =>
      writeEngineFile(registry, environmentId, { cwd: workspaceRoot, relativePath, contents }),
    sha256: (text) => ExpoCrypto.digestStringAsync(ExpoCrypto.CryptoDigestAlgorithm.SHA256, text),
  });
}

export async function renderAndWriteRegistry(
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
  return serializePerBoard(boardQueueKey(boardRef), async () => {
    const { environmentId, workspaceRoot } = boardRef.project;
    const boardPath = `${BOARDS_DIR}/${boardRef.folder}/${BOARD_FILE}`;
    const files = engineFiles(registry, environmentId);
    const rawBoard = await files.read(workspaceRoot, boardPath);
    if (rawBoard === null) return "Could not read board.json.";
    const loaded = parseBoardForLoad(rawBoard);
    if (!loaded.ok) return loaded.issue.message;
    const updatedBoard: Board =
      enabled === null
        ? (() => {
            const { autoRouting: _cleared, ...rest } = loaded.board;
            return rest;
          })()
        : { ...loaded.board, autoRouting: enabled };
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
  return serializePerBoard(boardQueueKey(boardRef), async () => {
    const normalized = normalizeAntigravityProject(raw);
    if (Result.isFailure(normalized)) return normalized.failure;
    const { environmentId, workspaceRoot } = boardRef.project;
    const boardPath = `${BOARDS_DIR}/${boardRef.folder}/${BOARD_FILE}`;
    const files = engineFiles(registry, environmentId);
    const rawBoard = await files.read(workspaceRoot, boardPath);
    if (rawBoard === null) return "Could not read board.json.";
    const loaded = parseBoardForLoad(rawBoard);
    if (!loaded.ok) return loaded.issue.message;
    const updatedBoard = withAntigravityProject(loaded.board, normalized.success);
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
  return serializePerBoard(boardQueueKey(boardRef), async () => {
    const { environmentId, workspaceRoot } = boardRef.project;
    const boardPath = `${BOARDS_DIR}/${boardRef.folder}/${BOARD_FILE}`;
    const files = engineFiles(registry, environmentId);
    const rawBoard = await files.read(workspaceRoot, boardPath);
    if (rawBoard === null) return "Could not read board.json.";
    const loaded = parseBoardForLoad(rawBoard);
    if (!loaded.ok) return loaded.issue.message;
    const canonical =
      nextName === undefined || nextName === SYSTEM_TEMPLATE.name
        ? undefined
        : isReviewTemplateOff(nextName)
          ? REVIEW_TEMPLATE_OFF
          : nextName;
    const { reviewTemplate: _prev, ...rest } = loaded.board;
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

export interface ApprovedPhoneSettingOutcome {
  readonly summary: string;
  readonly followUpNote?: string;
}

export function applyBoardSettingFromPhone(
  registry: AtomRegistry.AtomRegistry,
  boardRef: { readonly project: EnvironmentProject; readonly folder: string },
  itemId: string,
  write: AnySettingChangeWrite,
  context: RoleContext,
  providers: ReadonlyArray<ServerProvider>,
  settings: ServerSettings | null = null,
  customTemplates: ReadonlyArray<ReviewTemplate> = [],
): Promise<ApprovedPhoneSettingOutcome> {
  return serializePerBoard(boardQueueKey(boardRef), async () => {
    const { environmentId, workspaceRoot } = boardRef.project;
    const boardPath = `${BOARDS_DIR}/${boardRef.folder}/${BOARD_FILE}`;
    const files = engineFiles(registry, environmentId);
    const rawBoard = await files.read(workspaceRoot, boardPath);
    if (rawBoard === null) throw new Error("Could not read board.json.");
    const loaded = parseBoardForLoad(rawBoard);
    if (!loaded.ok) throw new Error(loaded.issue.message);
    assertLedgerReadable(loaded.board, "settingRequests");
    const existingRequests = loaded.board.settingRequests;
    if (existingRequests !== undefined && Object.hasOwn(existingRequests, itemId)) {
      return { summary: existingRequests[itemId] ?? "" };
    }

    const reject = async (reason: string): Promise<never> => {
      const summary = `Rejected: ${reason}`;
      await writeEngineFile(registry, environmentId, {
        cwd: workspaceRoot,
        relativePath: boardPath,
        contents: serializeBoard({
          ...loaded.board,
          settingRequests: { ...loaded.board.settingRequests, [itemId]: summary },
        }),
      });
      registry.refresh(boardListAtom);
      throw new Error(reason);
    };

    if (isRejectedSettingWrite(write)) return reject(write.rejectionReason);
    const decoded = decodeAllowedSettingWrite(write);
    if (Result.isFailure(decoded)) return reject("invalid setting change payload");
    const allowed = decoded.success;
    if (settingTrustTier(allowed) !== "approve") {
      throw new Error("Automatic setting changes apply on desktop.");
    }
    const customNames = customTemplates.map((template) => template.name);
    if (!isApprovableOnMobile(allowed, customNames)) {
      throw new Error("Approve on desktop (stored in PC settings).");
    }

    const engineContext = buildEngineValidationContext(settings, providers, boardRef.project.id);
    const validation = validateSettingChange(allowed, {
      roleProblem: (role, value) => roleTargetProblem(role, roleTargetFromSetting(value), context),
      orchestratorProblem: (target) =>
        instanceTargetProblem(target.instanceId, target.model, target.effort, context),
      knownReviewTemplates: [...SHIPPED_TEMPLATE_NAMES, ...customNames],
      knownTicketSkills: [],
      instanceExists: (instanceId) =>
        context.instances.some((instance) => instance.instanceId === instanceId),
      ...engineContext,
    });
    if (!validation.ok) return reject(validation.reason);

    const validated = validation.write;
    const summary = `Applied: ${validation.summary}`;
    const owner = settingOwner(validated);

    if (owner === "board" && validated.scope === "board") {
      let updated = applyBoardSettingChange(loaded.board, validated);
      updated = {
        ...updated,
        settingRequests: { ...updated.settingRequests, [itemId]: summary },
      };
      await writeEngineFile(registry, environmentId, {
        cwd: workspaceRoot,
        relativePath: boardPath,
        contents: serializeBoard(updated),
      });
      if (validated.key === "supervisors" && validated.value === true) {
        await syncSupervisorBundle(registry, boardRef);
      }
      if (validated.key === "preferCloud" || validated.key === "supervisors") {
        await renderAndWriteRegistry(registry, boardRef, updated, context, providers);
      }
      registry.refresh(boardListAtom);
      let followUpNote: string | undefined;
      if (
        validated.key === "builderCap" ||
        validated.key === "preferCloud" ||
        validated.key === "supervisors" ||
        validated.key === "cloudBuilderCap" ||
        validated.key === "antigravityProject"
      ) {
        const boardDir = `${workspaceRoot}/${BOARDS_DIR}/${boardRef.folder}`;
        followUpNote = buildersMessage(updated, boardDir);
      } else if (validated.key === "reviewTemplate") {
        followUpNote = templateChangeMessage(pickTemplate(updated.reviewTemplate, customTemplates));
      }
      return { summary, ...(followUpNote === undefined ? {} : { followUpNote }) };
    }

    if (owner === "engine" && isEngineSettingWrite(validated)) {
      if (settings === null) {
        throw new Error("Engine settings have not loaded yet.");
      }
      const patch = enginePatchForSetting(
        validated,
        settings,
        { id: boardRef.project.id, scripts: boardRef.project.scripts },
        providers,
      );
      if (Result.isFailure(patch)) return reject(patch.failure);
      const updated = await runAtomCommand(
        registry,
        serverEnvironment.updateSettings,
        { environmentId, input: patch.success },
        { reportFailure: false },
      );
      if (updated._tag === "Failure") return reject(failureText(updated));
      await writeEngineFile(registry, environmentId, {
        cwd: workspaceRoot,
        relativePath: boardPath,
        contents: serializeBoard({
          ...loaded.board,
          settingRequests: { ...loaded.board.settingRequests, [itemId]: summary },
        }),
      });
      registry.refresh(boardListAtom);
      return { summary };
    }

    throw new Error("Approve on desktop (stored in PC settings).");
  });
}
