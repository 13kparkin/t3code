import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ServerProvider } from "@t3tools/contracts/server";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { buildEngineValidationContext, enginePatchForSetting } from "./settingChangeEngine";

const PROJECT_ID = ProjectId.make("proj-1");
const PROJECT = { id: PROJECT_ID, scripts: [] };

const baseSettings: ServerSettings = {
  ...DEFAULT_SERVER_SETTINGS,
  branchNamingMode: "static",
  branchNamePrefix: "t3",
  branchNameInstructions: "",
  worktreesDirectory: "",
  worktreeCleanup: null,
  storageCleanup: {
    ...DEFAULT_SERVER_SETTINGS.storageCleanup,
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
};

const providers: ReadonlyArray<ServerProvider> = [
  Schema.decodeUnknownSync(ServerProvider)({
    instanceId: "claudeAgent",
    driver: "claudeAgent",
    displayName: "Claude Code",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    supportsTextGeneration: true,
    auth: { status: "authenticated" },
    checkedAt: "2026-12-27T12:00:00.000Z",
    models: [
      {
        slug: "claude-haiku-4-5",
        name: "Claude Haiku",
        isCustom: false,
        isDefault: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              type: "select",
              controlKind: "reasoning",
              label: "Effort",
              options: [
                { id: "low", label: "Low", isDefault: true },
                { id: "medium", label: "Medium" },
              ],
            },
          ],
        },
      },
    ],
  }),
];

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

    const lockedSettings: ServerSettings = {
      ...baseSettings,
      worktreeCleanup: { mode: "off" },
    };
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
