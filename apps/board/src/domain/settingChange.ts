import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { type Board, withAntigravityProject, withRoleTarget } from "./board";
import { isBoardInstance } from "./orchestratorInstanceId";
import {
  isReviewTemplateOff,
  REVIEW_TEMPLATE_OFF,
  REVIEW_TEMPLATE_OFF_LABEL,
  type ReviewTemplate,
  SHIPPED_TEMPLATES,
  validateReviewTemplateDelete,
  validateReviewTemplateSave,
} from "./reviewTemplate";
import {
  type BranchNamingModeValue,
  type DefaultOrchestratorValue,
  describeBranchNamingPatch,
  describeCleanupRules,
  describeReviewTemplateSave,
  SettingChangeWrite,
  type SettingPolicyKey,
  type SettingRoleTargetValue,
  type TextModelSelectionValue,
  validateBranchInstructions,
  validateBranchPrefix,
  validateCleanupRules,
  validateWorktreesDirectory,
  type WorktreeKeepWhenValue,
} from "./settingChangeValidation";

export {
  type BranchNamingModeValue,
  type DefaultOrchestratorValue,
  SettingChangeWrite,
  type SettingPolicyKey,
  type SettingRoleTargetValue,
  type TextModelSelectionValue,
  validateWorktreesDirectory,
  type WorktreeKeepWhenValue,
};

export const SETTING_TRUST_TIERS = ["auto", "approve", "forbidden"] as const;
export type SettingTrustTier = (typeof SETTING_TRUST_TIERS)[number];

export const SETTING_OWNERS = ["board", "engine", "desktop"] as const;
export type SettingOwner = (typeof SETTING_OWNERS)[number];

export const MAX_AUTO_CHANGES_PER_MINUTE = 5;
export const AUTO_RATE_WINDOW_MS = 60_000;

export const SETTING_META = {
  "board.roleTarget": { tier: "auto", owner: "board" },
  "board.autoRouting": { tier: "auto", owner: "board" },
  "board.builderCap": { tier: "approve", owner: "board" },
  "board.preferCloud": { tier: "approve", owner: "board" },
  "board.supervisors": { tier: "approve", owner: "board" },
  "board.cloudBuilderCap": { tier: "approve", owner: "board" },
  "board.antigravityProject": { tier: "approve", owner: "board" },
  "board.reviewTemplate": { tier: "approve", owner: "board" },
  "project.branchNaming": { tier: "approve", owner: "engine" },
  "project.storageCleanup": { tier: "approve", owner: "engine" },
  "app.branchNaming": { tier: "approve", owner: "engine" },
  "app.worktreesDirectory": { tier: "approve", owner: "engine" },
  "app.storageCleanup": { tier: "approve", owner: "engine" },
  "app.enableProviderUpdateChecks": { tier: "approve", owner: "engine" },
  "app.textGenerationModelSelection": { tier: "approve", owner: "engine" },
  "app.sourceControlWriterModelSelection": { tier: "approve", owner: "engine" },
  "app.roleDefault": { tier: "approve", owner: "desktop" },
  "app.autoRoutingDefault": { tier: "approve", owner: "desktop" },
  "app.defaultOrchestrator": { tier: "approve", owner: "desktop" },
  "app.ticketSkill": { tier: "approve", owner: "desktop" },
  "app.reviewTemplateSave": { tier: "approve", owner: "desktop" },
  "app.reviewTemplateDelete": { tier: "approve", owner: "desktop" },
  "app.autoUpdate": { tier: "approve", owner: "desktop" },
  "app.appPrereleases": { tier: "approve", owner: "desktop" },
} as const satisfies Record<
  SettingPolicyKey,
  { readonly tier: Exclude<SettingTrustTier, "forbidden">; readonly owner: SettingOwner }
>;

export const SETTING_TRUST_TIER = {
  "board.roleTarget": SETTING_META["board.roleTarget"].tier,
  "board.autoRouting": SETTING_META["board.autoRouting"].tier,
  "board.builderCap": SETTING_META["board.builderCap"].tier,
  "board.preferCloud": SETTING_META["board.preferCloud"].tier,
  "board.supervisors": SETTING_META["board.supervisors"].tier,
  "board.cloudBuilderCap": SETTING_META["board.cloudBuilderCap"].tier,
  "board.antigravityProject": SETTING_META["board.antigravityProject"].tier,
  "board.reviewTemplate": SETTING_META["board.reviewTemplate"].tier,
  "project.branchNaming": SETTING_META["project.branchNaming"].tier,
  "project.storageCleanup": SETTING_META["project.storageCleanup"].tier,
  "app.branchNaming": SETTING_META["app.branchNaming"].tier,
  "app.worktreesDirectory": SETTING_META["app.worktreesDirectory"].tier,
  "app.storageCleanup": SETTING_META["app.storageCleanup"].tier,
  "app.enableProviderUpdateChecks": SETTING_META["app.enableProviderUpdateChecks"].tier,
  "app.textGenerationModelSelection": SETTING_META["app.textGenerationModelSelection"].tier,
  "app.sourceControlWriterModelSelection":
    SETTING_META["app.sourceControlWriterModelSelection"].tier,
  "app.roleDefault": SETTING_META["app.roleDefault"].tier,
  "app.autoRoutingDefault": SETTING_META["app.autoRoutingDefault"].tier,
  "app.defaultOrchestrator": SETTING_META["app.defaultOrchestrator"].tier,
  "app.ticketSkill": SETTING_META["app.ticketSkill"].tier,
  "app.reviewTemplateSave": SETTING_META["app.reviewTemplateSave"].tier,
  "app.reviewTemplateDelete": SETTING_META["app.reviewTemplateDelete"].tier,
  "app.autoUpdate": SETTING_META["app.autoUpdate"].tier,
  "app.appPrereleases": SETTING_META["app.appPrereleases"].tier,
} as const satisfies Record<SettingPolicyKey, Exclude<SettingTrustTier, "forbidden">>;

export const RejectedSettingChangeWrite = Schema.Struct({
  scope: Schema.optionalKey(Schema.String),
  key: Schema.optionalKey(Schema.String),
  setting: Schema.optionalKey(Schema.String),
  value: Schema.optionalKey(Schema.Unknown),
  reason: Schema.optionalKey(Schema.String),
  rejected: Schema.Literal(true),
  rejectionReason: Schema.String,
});
export type RejectedSettingChangeWrite = typeof RejectedSettingChangeWrite.Type;

export const AnySettingChangeWrite = Schema.Union([SettingChangeWrite, RejectedSettingChangeWrite]);
export type AnySettingChangeWrite = typeof AnySettingChangeWrite.Type;

export const isRejectedSettingWrite = (
  write: AnySettingChangeWrite,
): write is RejectedSettingChangeWrite => "rejected" in write && write.rejected === true;

export function settingPolicyKey(write: SettingChangeWrite): SettingPolicyKey {
  if (write.scope === "board") return `board.${write.key}`;
  if (write.scope === "project") return `project.${write.key}`;
  return `app.${write.key}`;
}

export function settingOwner(write: SettingChangeWrite): SettingOwner {
  return SETTING_META[settingPolicyKey(write)].owner;
}

function targetInstanceId(write: SettingChangeWrite): string | undefined {
  if (write.key === "roleTarget" || write.key === "roleDefault") return write.value.instanceId;
  if (
    write.key === "defaultOrchestrator" ||
    write.key === "textGenerationModelSelection" ||
    write.key === "sourceControlWriterModelSelection"
  ) {
    return write.value?.instanceId;
  }
  return undefined;
}

export function settingTrustTier(write: AnySettingChangeWrite): SettingTrustTier {
  if (isRejectedSettingWrite(write)) return "forbidden";
  if (write.key === "worktreesDirectory" && validateWorktreesDirectory(write.value) !== null) {
    return "forbidden";
  }
  const instanceId = targetInstanceId(write);
  if (instanceId !== undefined && isBoardInstance(instanceId)) return "forbidden";
  return SETTING_META[settingPolicyKey(write)].tier;
}

export function isApprovableOnMobile(
  write: AnySettingChangeWrite,
  knownCustomTemplates: ReadonlyArray<string> = [],
): boolean {
  if (isRejectedSettingWrite(write)) return false;
  if (settingTrustTier(write) !== "approve") return false;
  const meta = SETTING_META[settingPolicyKey(write)];
  if (meta.owner === "desktop") return false;
  if (write.scope === "board" && write.key === "reviewTemplate") {
    if (write.value === null || isReviewTemplateOff(write.value)) return true;
    return (
      SHIPPED_TEMPLATES.some((template) => template.name === write.value) ||
      knownCustomTemplates.includes(write.value)
    );
  }
  return true;
}

export const decodeAllowedSettingWrite = Schema.decodeUnknownResult(SettingChangeWrite);
const decodeRejectedEnvelope = Schema.decodeUnknownOption(RejectedSettingChangeWrite);
const RawSettingEnvelope = Schema.Struct({
  scope: Schema.optionalKey(Schema.String),
  key: Schema.optionalKey(Schema.String),
  setting: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.String),
});
const decodeRawEnvelope = Schema.decodeUnknownOption(RawSettingEnvelope);

export function parseRawSettingWrite(
  raw: Schema.Schema.Type<typeof Schema.Unknown>,
): AnySettingChangeWrite {
  const allowed = decodeAllowedSettingWrite(raw);
  if (Result.isSuccess(allowed)) return allowed.success;
  const rejected = decodeRejectedEnvelope(raw);
  if (Option.isSome(rejected)) return rejected.value;
  const env: typeof RawSettingEnvelope.Type = Option.getOrElse(decodeRawEnvelope(raw), () => ({}));
  const setting =
    env.setting ??
    (env.scope !== undefined && env.key !== undefined
      ? `${env.scope}.${env.key}`
      : (env.key ?? "unknown"));
  const isKnownKey = Object.hasOwn(SETTING_META, setting);
  return {
    ...(env.scope === undefined ? {} : { scope: env.scope }),
    ...(env.key === undefined ? {} : { key: env.key }),
    setting,
    ...(env.reason === undefined ? {} : { reason: env.reason }),
    rejected: true,
    rejectionReason: isKnownKey
      ? `invalid value for ${setting}`
      : `${setting} is forbidden for agent modification`,
  };
}

const describeTextModel = (value: TextModelSelectionValue) =>
  `${value.instanceId} / ${value.model}${value.effort === undefined ? "" : `, ${value.effort}`}`;

export function describeSettingChange(write: AnySettingChangeWrite): string {
  if (isRejectedSettingWrite(write)) {
    return `Rejected: ${write.rejectionReason}`;
  }
  switch (write.key) {
    case "roleTarget":
    case "roleDefault": {
      const { role, instanceId, model, effort } = write.value;
      const target =
        model === null
          ? "default"
          : [instanceId, [model, effort].filter(Boolean).join(", ")].filter(Boolean).join(" / ");
      return `${write.scope}.${write.key}: ${role} -> ${target}`;
    }
    case "autoRouting":
      return `board.autoRouting -> ${write.value === null ? "inherit all boards" : write.value ? "on" : "off"}`;
    case "autoRoutingDefault":
      return `app.autoRoutingDefault -> ${write.value ? "on" : "off"}`;
    case "builderCap":
      return `board.builderCap -> ${write.value}`;
    case "preferCloud":
      return `board.preferCloud -> ${write.value ? "on" : "off"}`;
    case "supervisors":
      return `board.supervisors -> ${write.value ? "on" : "off"}`;
    case "cloudBuilderCap":
      return `board.cloudBuilderCap -> ${write.value}`;
    case "antigravityProject":
      return write.value === null
        ? "board.antigravityProject -> default (<owner>/<repo>)"
        : `board.antigravityProject -> ${write.value}`;
    case "reviewTemplate":
      return `board.reviewTemplate -> ${
        write.value === null
          ? "Review loop (default)"
          : isReviewTemplateOff(write.value)
            ? REVIEW_TEMPLATE_OFF_LABEL
            : write.value
      }`;
    case "branchNaming":
      if (write.scope === "project" && write.value === null) {
        return "project.branchNaming -> inherit all defaults";
      }
      return `${write.scope}.branchNaming -> ${describeBranchNamingPatch(write.value!)}`;
    case "worktreesDirectory":
      return `app.worktreesDirectory -> ${write.value.trim() === "" ? "(T3 default)" : write.value.trim()}`;
    case "storageCleanup":
      if (write.scope === "project") {
        if (write.value.mode === "custom" && write.value.rules !== undefined) {
          return `project.storageCleanup -> custom (${describeCleanupRules(write.value.rules)})`;
        }
        return `project.storageCleanup -> ${write.value.mode}`;
      }
      return `app.storageCleanup -> ${describeCleanupRules(write.value)}`;
    case "enableProviderUpdateChecks":
      return `app.enableProviderUpdateChecks -> ${write.value ? "on" : "off"}`;
    case "textGenerationModelSelection":
      return `app.textGenerationModelSelection -> ${describeTextModel(write.value)}`;
    case "sourceControlWriterModelSelection":
      return write.value === null
        ? "app.sourceControlWriterModelSelection -> follow text generation"
        : `app.sourceControlWriterModelSelection -> ${describeTextModel(write.value)}`;
    case "defaultOrchestrator":
      return write.value === null
        ? "app.defaultOrchestrator -> built-in default"
        : `app.defaultOrchestrator -> ${write.value.instanceId} / ${write.value.model}, ${write.value.effort}`;
    case "ticketSkill":
      return write.value === null
        ? "app.ticketSkill -> create-ticket (default)"
        : `app.ticketSkill -> ${write.value.name}${write.value.projectSkill ? " (project skill)" : ""}`;
    case "reviewTemplateSave":
      return describeReviewTemplateSave(write.value);
    case "reviewTemplateDelete":
      return `app.reviewTemplateDelete -> delete "${write.value.name}"`;
    case "autoUpdate": {
      const parts: string[] = [];
      if (write.value.engine !== undefined) {
        parts.push(`engine=${write.value.engine ? "on" : "off"}`);
      }
      if (write.value.providers !== undefined) {
        parts.push(`providers=${write.value.providers ? "on" : "off"}`);
      }
      return `app.autoUpdate -> ${parts.join(", ")}`;
    }
    case "appPrereleases":
      return `app.appPrereleases -> ${write.value ? "on" : "off"}`;
  }
}

export type SettingValidationResult =
  | {
      readonly ok: true;
      readonly tier: "auto" | "approve";
      readonly scope: "board" | "project" | "app";
      readonly owner: SettingOwner;
      readonly write: SettingChangeWrite;
      readonly summary: string;
    }
  | {
      readonly ok: false;
      readonly tier: SettingTrustTier;
      readonly reason: string;
    };

export interface SettingValidationContext {
  readonly roleProblem: (role: string, target: SettingRoleTargetValue) => string | null;
  readonly orchestratorProblem?: (target: DefaultOrchestratorValue) => string | null;
  readonly textModelProblem?: (target: TextModelSelectionValue) => string | null;
  readonly cleanupEditable?: (scope: "project" | "app") => boolean;
  readonly knownReviewTemplates: ReadonlyArray<string>;
  readonly existingCustomTemplates?: ReadonlyArray<ReviewTemplate>;
  readonly knownTemplateSkills?: ReadonlyArray<string>;
  readonly machineTemplateSkills?: ReadonlyArray<string>;
  readonly knownTicketSkills: ReadonlyArray<string>;
  readonly instanceExists?: (instanceId: string) => boolean;
}

export function validateSettingChange(
  write: AnySettingChangeWrite,
  context: SettingValidationContext,
): SettingValidationResult {
  if (isRejectedSettingWrite(write)) {
    return { ok: false, tier: "forbidden", reason: write.rejectionReason };
  }
  const { tier, owner } = SETTING_META[settingPolicyKey(write)];

  if (write.key === "roleTarget" || write.key === "roleDefault") {
    const instanceId = write.value.instanceId;
    if (instanceId !== undefined && isBoardInstance(instanceId)) {
      return {
        ok: false,
        tier: "forbidden",
        reason: `${instanceId} is a board-managed instance and cannot be picked directly`,
      };
    }
    const problem = context.roleProblem(write.value.role, write.value);
    if (problem !== null) return { ok: false, tier, reason: problem };
  } else if (write.key === "defaultOrchestrator" && write.value !== null) {
    if (isBoardInstance(write.value.instanceId)) {
      return {
        ok: false,
        tier: "forbidden",
        reason: `${write.value.instanceId} is a board-managed instance and cannot be picked directly`,
      };
    }
    if (context.orchestratorProblem !== undefined) {
      const problem = context.orchestratorProblem(write.value);
      if (problem !== null) return { ok: false, tier, reason: problem };
    } else if (context.instanceExists && !context.instanceExists(write.value.instanceId)) {
      return {
        ok: false,
        tier,
        reason: `${write.value.instanceId} is not an active provider instance`,
      };
    }
  } else if (
    (write.key === "textGenerationModelSelection" ||
      write.key === "sourceControlWriterModelSelection") &&
    write.value !== null
  ) {
    if (isBoardInstance(write.value.instanceId)) {
      return {
        ok: false,
        tier: "forbidden",
        reason: `${write.value.instanceId} is a board-managed instance and cannot be picked directly`,
      };
    }
    if (context.textModelProblem !== undefined) {
      const problem = context.textModelProblem(write.value);
      if (problem !== null) return { ok: false, tier, reason: problem };
    } else if (context.instanceExists && !context.instanceExists(write.value.instanceId)) {
      return {
        ok: false,
        tier,
        reason: `${write.value.instanceId} is not an active provider instance`,
      };
    }
  } else if (write.key === "reviewTemplate" && write.value !== null) {
    if (!isReviewTemplateOff(write.value) && !context.knownReviewTemplates.includes(write.value)) {
      return { ok: false, tier, reason: `unknown review template "${write.value}"` };
    }
  } else if (write.key === "ticketSkill" && write.value !== null) {
    if (!context.knownTicketSkills.includes(write.value.name)) {
      return { ok: false, tier, reason: `unknown ticket skill "${write.value.name}"` };
    }
  } else if (write.key === "worktreesDirectory") {
    const pathProblem = validateWorktreesDirectory(write.value);
    if (pathProblem !== null) return { ok: false, tier: "forbidden", reason: pathProblem };
  } else if (write.key === "branchNaming" && write.value !== null) {
    const hasAny =
      write.value.branchNamingMode !== undefined ||
      write.value.branchNamePrefix !== undefined ||
      write.value.branchNameInstructions !== undefined;
    if (!hasAny) {
      return { ok: false, tier, reason: `${write.scope}.branchNaming requires at least one field` };
    }
    const prefix = write.value.branchNamePrefix;
    if (prefix !== undefined && prefix !== null) {
      const prefixProblem = validateBranchPrefix(prefix);
      if (prefixProblem !== null) return { ok: false, tier, reason: prefixProblem };
    }
    const instructions = write.value.branchNameInstructions;
    if (instructions !== undefined && instructions !== null) {
      const instProblem = validateBranchInstructions(instructions);
      if (instProblem !== null) return { ok: false, tier, reason: instProblem };
    }
  } else if (write.key === "storageCleanup") {
    if (write.scope === "app") {
      if (context.cleanupEditable !== undefined && !context.cleanupEditable("app")) {
        return { ok: false, tier, reason: "machine worktree cleanup policy is locked" };
      }
      const rulesProblem = validateCleanupRules(write.value);
      if (rulesProblem !== null) return { ok: false, tier, reason: rulesProblem };
    } else if (write.value.mode === "custom" && write.value.rules !== undefined) {
      const rulesProblem = validateCleanupRules(write.value.rules);
      if (rulesProblem !== null) return { ok: false, tier, reason: rulesProblem };
    }
  } else if (write.key === "reviewTemplateSave") {
    const checked = validateReviewTemplateSave(write.value, {
      custom: context.existingCustomTemplates ?? [],
      ...(context.knownTemplateSkills === undefined
        ? {}
        : { knownSkills: context.knownTemplateSkills }),
      ...(context.machineTemplateSkills === undefined
        ? {}
        : { machineSkills: context.machineTemplateSkills }),
    });
    if (Result.isFailure(checked)) return { ok: false, tier, reason: checked.failure };
  } else if (write.key === "reviewTemplateDelete") {
    const checked = validateReviewTemplateDelete(
      write.value.name,
      context.existingCustomTemplates ?? [],
    );
    if (Result.isFailure(checked)) return { ok: false, tier, reason: checked.failure };
  } else if (write.key === "autoUpdate") {
    if (write.value.engine === undefined && write.value.providers === undefined) {
      return { ok: false, tier, reason: "app.autoUpdate requires engine or providers" };
    }
  }

  return {
    ok: true,
    tier,
    scope: write.scope,
    owner,
    write,
    summary: describeSettingChange(write),
  };
}

export function roleTargetFromSetting(value: SettingRoleTargetValue) {
  return value.model === null
    ? null
    : {
        ...(value.instanceId === undefined ? {} : { instanceId: value.instanceId }),
        model: value.model,
        ...(value.effort === undefined ? {} : { effort: value.effort }),
      };
}

export function applyBoardSettingChange(
  board: Board,
  write: Extract<SettingChangeWrite, { readonly scope: "board" }>,
): Board {
  switch (write.key) {
    case "roleTarget":
      return withRoleTarget(board, write.value.role, roleTargetFromSetting(write.value));
    case "autoRouting": {
      if (write.value === null) {
        const { autoRouting: _cleared, ...rest } = board;
        return rest;
      }
      return { ...board, autoRouting: write.value };
    }
    case "builderCap":
      return { ...board, builderCap: write.value };
    case "preferCloud":
      return { ...board, preferCloud: write.value };
    case "supervisors":
      return { ...board, supervisors: write.value };
    case "cloudBuilderCap":
      return { ...board, cloudBuilderCap: write.value };
    case "antigravityProject":
      return withAntigravityProject(board, write.value);
    case "reviewTemplate": {
      if (write.value === null) {
        const { reviewTemplate: _cleared, ...rest } = board;
        return rest;
      }
      return {
        ...board,
        reviewTemplate: isReviewTemplateOff(write.value) ? REVIEW_TEMPLATE_OFF : write.value,
      };
    }
  }
}

export function pruneRateWindow(timestampsMs: ReadonlyArray<number>, nowMs: number): number[] {
  return timestampsMs.filter((ts) => nowMs - ts < AUTO_RATE_WINDOW_MS);
}

export function canApplyAutoChange(timestampsMs: ReadonlyArray<number>, nowMs: number): boolean {
  return pruneRateWindow(timestampsMs, nowMs).length < MAX_AUTO_CHANGES_PER_MINUTE;
}
