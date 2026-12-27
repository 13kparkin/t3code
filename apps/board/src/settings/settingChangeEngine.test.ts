import {
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import { buildEngineValidationContext, enginePatchForSetting } from "./settingChangeEngine";

const PROJECT_ID = ProjectId.make("proj-1");
const PROJECT = { id: PROJECT_ID, scripts: [] };

const baseSettings = {
  branchNamingMode: "static",
  branchNamePrefix: "t3",
  branchNameInstructions: "",
  worktreesDirectory: "",
  worktreeCleanup: null,
  storageCleanup: {
    browserArtifactsAfterDays: null,
    logsAfterDays: null,
    worktreeKeepWhen: "uncommitted-changes",
    worktreeAfterDays: 14,
    worktreeSettledAfterDays: 3,
    worktreeOnMerge: true,
    worktreeOnDelete: false,
    worktreeUnchanged: false,
  },
  enableProviderUpdateChecks: true,
  projectSettingsOverrides: {
    [PROJECT_ID]: {
      branchNamingMode: "semantic",
      branchNamePrefix: "feat/",
    },
  },
  defaultProjectScripts: [],
  projectSettingsFolded: false,
  projectScriptOverrides: {},
} as unknown as ServerSettings;

const providers = [
  {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude Code",
    enabled: true,
    installed: true,
    availability: "available",
    supportsTextGeneration: true,
    auth: { status: "authenticated" },
    models: [
      {
        slug: "claude-haiku-4-5",
        name: "Claude Haiku",
        isDefault: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              type: "select",
              controlKind: "reasoning",
              options: [
                { id: "low", label: "Low", isDefault: true },
                { id: "medium", label: "Medium" },
              ],
            },
          ],
        },
      },
    ],
  },
] as unknown as ReadonlyArray<ServerProvider>;

describe("settingChangeEngine", () => {
  it("builds atomic project.branchNaming patches supporting mixed updates, partial null resets, and full null reset", () => {
    const partial = enginePatchForSetting(
      {
        scope: "project",
        key: "branchNaming",
        value: { branchNamePrefix: null, branchNameInstructions: "  use ticket keys  " },
      },
      baseSettings,
      PROJECT,
      providers,
    );
    expect(Result.isSuccess(partial)).toBe(true);
    if (Result.isSuccess(partial)) {
      expect(partial.success.patch.projectSettingsOverrides?.[PROJECT_ID]).toEqual({
        branchNamingMode: "semantic",
        branchNameInstructions: "use ticket keys",
      });
    }

    const resetAll = enginePatchForSetting(
      { scope: "project", key: "branchNaming", value: null },
      baseSettings,
      PROJECT,
      providers,
    );
    expect(Result.isSuccess(resetAll)).toBe(true);
    if (Result.isSuccess(resetAll)) {
      expect(resetAll.success.patch.projectSettingsOverrides?.[PROJECT_ID]).toBeNull();
    }
  });

  it("handles project.storageCleanup modes and enforces machine cleanup lock on app.storageCleanup", () => {
    const custom = enginePatchForSetting(
      {
        scope: "project",
        key: "storageCleanup",
        value: { mode: "custom", rules: { worktreeAfterDays: 7, worktreeOnMerge: true } },
      },
      baseSettings,
      PROJECT,
      providers,
    );
    expect(Result.isSuccess(custom)).toBe(true);
    if (Result.isSuccess(custom)) {
      expect(custom.success.patch.projectSettingsOverrides?.[PROJECT_ID]?.worktreeCleanup).toEqual({
        mode: "custom",
        rules: expect.objectContaining({ worktreeAfterDays: 7, worktreeOnMerge: true }),
      });
    }

    const lockedSettings = {
      ...baseSettings,
      worktreeCleanup: { mode: "off" },
    } as unknown as ServerSettings;
    const lockedCtx = buildEngineValidationContext(lockedSettings, providers, PROJECT_ID);
    expect(lockedCtx.cleanupEditable("app")).toBe(false);
    const blocked = enginePatchForSetting(
      { scope: "app", key: "storageCleanup", value: { worktreeAfterDays: 10 } },
      lockedSettings,
      PROJECT,
      providers,
    );
    expect(Result.isFailure(blocked)).toBe(true);
  });

  it("validates and builds textGenerationModelSelection, sourceControlWriterModelSelection, worktreesDirectory, and enableProviderUpdateChecks patches", () => {
    const ctx = buildEngineValidationContext(baseSettings, providers, PROJECT_ID);
    expect(
      ctx.textModelProblem({ instanceId: "claudeAgent", model: "claude-haiku-4-5", effort: "low" }),
    ).toBeNull();
    expect(ctx.textModelProblem({ instanceId: "claudeAgent", model: "missing-model" })).toContain(
      "does not offer model",
    );

    const textModel = enginePatchForSetting(
      {
        scope: "app",
        key: "textGenerationModelSelection",
        value: { instanceId: "claudeAgent", model: "claude-haiku-4-5", effort: "medium" },
      },
      baseSettings,
      PROJECT,
      providers,
    );
    expect(Result.isSuccess(textModel)).toBe(true);
    if (Result.isSuccess(textModel)) {
      expect(textModel.success.patch.textGenerationModelSelection).toEqual({
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-haiku-4-5",
        options: [{ id: "effort", value: "medium" }],
      });
    }

    const clearScw = enginePatchForSetting(
      { scope: "app", key: "sourceControlWriterModelSelection", value: null },
      baseSettings,
      PROJECT,
      providers,
    );
    expect(Result.isSuccess(clearScw)).toBe(true);
    if (Result.isSuccess(clearScw)) {
      expect(clearScw.success.patch.sourceControlWriterModelSelection).toBeNull();
    }

    const worktrees = enginePatchForSetting(
      { scope: "app", key: "worktreesDirectory", value: " ~/worktrees " },
      baseSettings,
      PROJECT,
      providers,
    );
    expect(Result.isSuccess(worktrees)).toBe(true);
    if (Result.isSuccess(worktrees)) {
      expect(worktrees.success.patch.worktreesDirectory).toBe("~/worktrees");
    }

    const checks = enginePatchForSetting(
      { scope: "app", key: "enableProviderUpdateChecks", value: false },
      baseSettings,
      PROJECT,
      providers,
    );
    expect(Result.isSuccess(checks)).toBe(true);
    if (Result.isSuccess(checks)) {
      expect(checks.success.patch.enableProviderUpdateChecks).toBe(false);
    }
  });
});
