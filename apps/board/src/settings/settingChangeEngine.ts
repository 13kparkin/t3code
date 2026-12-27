import type {
  BranchNamingMode,
  ProjectId,
  ProjectSettingsOverrides,
  ServerProvider,
  ServerSettings,
  WorktreeKeepWhen,
} from "@t3tools/contracts";
import * as Result from "effect/Result";

import type {
  BranchNamingModeValue,
  SettingChangeWrite,
  TextModelSelectionValue,
  WorktreeKeepWhenValue,
} from "../domain/settingChange";
import { modelSelectionOf, selectionWarning, textInstances } from "../providers/providers";
import {
  cleanupValues,
  type ProjectRef,
  resetOverride,
  saveBranchNaming,
  saveCleanupMode,
  saveCleanupRules,
  saveProviderUpdateChecks,
  saveWorktreesDirectory,
  type SettingsInput,
} from "./settingsModel";

// Compile-time checks ensuring pure domain unions stay aligned with @t3tools/contracts.
const _branchNamingModes = ["static", "semantic", "custom"] as const satisfies ReadonlyArray<
  BranchNamingMode & BranchNamingModeValue
>;
const _keepWhenModes = [
  "any-local-files",
  "uncommitted-changes",
  "tracked-changes",
] as const satisfies ReadonlyArray<WorktreeKeepWhen & WorktreeKeepWhenValue>;
void _branchNamingModes;
void _keepWhenModes;

export type EngineSettingWrite = Extract<
  SettingChangeWrite,
  | { readonly scope: "project" }
  | {
      readonly scope: "app";
      readonly key:
        | "branchNaming"
        | "worktreesDirectory"
        | "storageCleanup"
        | "enableProviderUpdateChecks"
        | "textGenerationModelSelection"
        | "sourceControlWriterModelSelection";
    }
>;

export function isEngineSettingWrite(write: SettingChangeWrite): write is EngineSettingWrite {
  return (
    write.scope === "project" ||
    write.key === "branchNaming" ||
    write.key === "worktreesDirectory" ||
    write.key === "storageCleanup" ||
    write.key === "enableProviderUpdateChecks" ||
    write.key === "textGenerationModelSelection" ||
    write.key === "sourceControlWriterModelSelection"
  );
}

function textModelSelectionProblem(
  providers: ReadonlyArray<ServerProvider>,
  target: TextModelSelectionValue,
): string | null {
  const instances = textInstances(providers);
  const instance = instances.find((entry) => entry.instanceId === target.instanceId);
  if (instance === undefined) {
    return `${target.instanceId} is not an available text generation provider instance`;
  }
  const model = instance.models.find((entry) => entry.slug === target.model);
  if (model === undefined) {
    return `${target.instanceId} does not offer model "${target.model}"`;
  }
  if (target.effort !== undefined) {
    if (model.effort === null) {
      return `${target.model} does not accept an effort option`;
    }
    if (!model.effort.choices.some((choice) => choice.id === target.effort)) {
      return `${target.model} does not offer effort "${target.effort}"`;
    }
  }
  const selection = modelSelectionOf(instances, {
    instanceId: target.instanceId,
    model: target.model,
    effort: target.effort ?? "",
  });
  if (selection === null) {
    return `could not build model selection for ${target.instanceId} / ${target.model}`;
  }
  return selectionWarning(providers, selection);
}

/** Supplies engine-backed validation callbacks shared by desktop and mobile `setting_change` flows. */
export function buildEngineValidationContext(
  settings: ServerSettings | null,
  providers: ReadonlyArray<ServerProvider>,
  projectId: ProjectId,
) {
  return {
    textModelProblem: (target: TextModelSelectionValue) =>
      textModelSelectionProblem(providers, target),
    cleanupEditable: (scope: "project" | "app") =>
      settings === null
        ? true
        : cleanupValues(settings, scope === "project" ? projectId : null).editable,
  };
}

/** Converts an engine-owned `SettingChangeWrite` into the exact `server.updateSettings` patch used by Settings UI. */
export function enginePatchForSetting(
  write: EngineSettingWrite,
  settings: ServerSettings,
  project: ProjectRef,
  providers: ReadonlyArray<ServerProvider>,
): Result.Result<SettingsInput, string> {
  if (write.scope === "project") {
    if (write.key === "branchNaming") {
      if (write.value === null) {
        return Result.succeed(
          resetOverride(settings, project.id, [
            "branchNamingMode",
            "branchNamePrefix",
            "branchNameInstructions",
          ]),
        );
      }
      const current = settings.projectSettingsOverrides[project.id] ?? {};
      const next: Record<string, unknown> = { ...current };
      if (write.value.branchNamingMode === null) delete next["branchNamingMode"];
      else if (write.value.branchNamingMode !== undefined) {
        next["branchNamingMode"] = write.value.branchNamingMode;
      }
      if (write.value.branchNamePrefix === null) delete next["branchNamePrefix"];
      else if (write.value.branchNamePrefix !== undefined) {
        next["branchNamePrefix"] = write.value.branchNamePrefix.trim();
      }
      if (write.value.branchNameInstructions === null) delete next["branchNameInstructions"];
      else if (write.value.branchNameInstructions !== undefined) {
        next["branchNameInstructions"] = write.value.branchNameInstructions.trim();
      }
      const patchEntry = Object.keys(next).length === 0 ? null : (next as ProjectSettingsOverrides);
      return Result.succeed({
        patch: {
          projectSettingsOverrides: {
            [project.id]: patchEntry as NonNullable<
              NonNullable<SettingsInput["patch"]["projectSettingsOverrides"]>[ProjectId]
            > | null,
          },
        },
      });
    }
    if (write.value.mode === "custom" && write.value.rules !== undefined) {
      return Result.succeed(saveCleanupRules(settings, project.id, write.value.rules));
    }
    return Result.succeed(saveCleanupMode(settings, project.id, write.value.mode));
  }

  switch (write.key) {
    case "branchNaming":
      return Result.succeed(saveBranchNaming(settings, null, write.value));
    case "worktreesDirectory":
      return Result.succeed(saveWorktreesDirectory(write.value));
    case "storageCleanup":
      if (!cleanupValues(settings, null).editable) {
        return Result.fail("machine worktree cleanup policy is locked");
      }
      return Result.succeed(saveCleanupRules(settings, null, write.value));
    case "enableProviderUpdateChecks":
      return Result.succeed(saveProviderUpdateChecks(write.value));
    case "textGenerationModelSelection": {
      const problem = textModelSelectionProblem(providers, write.value);
      if (problem !== null) return Result.fail(problem);
      const selection = modelSelectionOf(textInstances(providers), {
        instanceId: write.value.instanceId,
        model: write.value.model,
        effort: write.value.effort ?? "",
      });
      if (selection === null) return Result.fail("invalid text generation model selection");
      return Result.succeed({ patch: { textGenerationModelSelection: selection } });
    }
    case "sourceControlWriterModelSelection": {
      if (write.value === null) {
        return Result.succeed({ patch: { sourceControlWriterModelSelection: null } });
      }
      const problem = textModelSelectionProblem(providers, write.value);
      if (problem !== null) return Result.fail(problem);
      const selection = modelSelectionOf(textInstances(providers), {
        instanceId: write.value.instanceId,
        model: write.value.model,
        effort: write.value.effort ?? "",
      });
      if (selection === null) return Result.fail("invalid source control writer model selection");
      return Result.succeed({ patch: { sourceControlWriterModelSelection: selection } });
    }
  }
}
