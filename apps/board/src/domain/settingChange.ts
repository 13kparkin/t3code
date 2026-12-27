import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { AntigravityProject, type Board, withAntigravityProject, withRoleTarget } from "./board";
import { MAX_BUILDER_CAP, MAX_CLOUD_BUILDER_CAP, MIN_BUILDER_CAP } from "./builderCap";
import { isBoardInstance } from "./orchestratorInstanceId";
import {
  isReviewTemplateOff,
  REVIEW_TEMPLATE_OFF,
  REVIEW_TEMPLATE_OFF_LABEL,
  ReviewTemplate,
  SHIPPED_TEMPLATES,
  validateReviewTemplateDelete,
  validateReviewTemplateSave,
} from "./reviewTemplate";
import { TicketSkill } from "./ticketSkill";

export const SETTING_TRUST_TIERS = ["auto", "approve", "forbidden"] as const;
export type SettingTrustTier = (typeof SETTING_TRUST_TIERS)[number];

export const SETTING_OWNERS = ["board", "engine", "desktop"] as const;
export type SettingOwner = (typeof SETTING_OWNERS)[number];

export const MAX_AUTO_CHANGES_PER_MINUTE = 5;
export const AUTO_RATE_WINDOW_MS = 60_000;

const MAX_BRANCH_PREFIX_LENGTH = 64;
const MAX_BRANCH_INSTRUCTIONS_LENGTH = 500;
const MAX_WORKTREES_DIR_LENGTH = 512;
const MAX_CLEANUP_DAYS = 3650;

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const INSTRUCTIONS_CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const UNSAFE_PATH_CHARS = /[\u0000-\u001f\u007f`$;|&<>]/;
const BRANCH_PREFIX_PATTERN = /^[A-Za-z0-9._/-]*$/;
const WINDOWS_DRIVE_PREFIX = /^[A-Za-z]:/;

const FORBIDDEN_SYSTEM_ROOTS = new Set([
  "etc",
  "usr",
  "bin",
  "sbin",
  "lib",
  "lib64",
  "var",
  "proc",
  "sys",
  "dev",
  "boot",
  "root",
  "run",
]);

const NonEmptyText = Schema.String.check(Schema.isNonEmpty());

export const BranchNamingModeValue = Schema.Literals(["static", "semantic", "custom"]);
export type BranchNamingModeValue = typeof BranchNamingModeValue.Type;

export const WorktreeKeepWhenValue = Schema.Literals([
  "any-local-files",
  "uncommitted-changes",
  "tracked-changes",
]);
export type WorktreeKeepWhenValue = typeof WorktreeKeepWhenValue.Type;

export const SettingRoleTargetValue = Schema.Struct({
  role: NonEmptyText,
  instanceId: Schema.optionalKey(NonEmptyText),
  model: Schema.NullOr(NonEmptyText),
  effort: Schema.optionalKey(NonEmptyText),
});
export type SettingRoleTargetValue = typeof SettingRoleTargetValue.Type;

export const DefaultOrchestratorValue = Schema.Struct({
  instanceId: NonEmptyText,
  model: NonEmptyText,
  effort: NonEmptyText,
});
export type DefaultOrchestratorValue = typeof DefaultOrchestratorValue.Type;

export const TextModelSelectionValue = Schema.Struct({
  instanceId: NonEmptyText,
  model: NonEmptyText,
  effort: Schema.optionalKey(NonEmptyText),
});
export type TextModelSelectionValue = typeof TextModelSelectionValue.Type;

export const AppBranchNamingValue = Schema.Struct({
  branchNamingMode: Schema.optionalKey(BranchNamingModeValue),
  branchNamePrefix: Schema.optionalKey(Schema.String),
  branchNameInstructions: Schema.optionalKey(Schema.String),
});
export type AppBranchNamingValue = typeof AppBranchNamingValue.Type;

export const ProjectBranchNamingValue = Schema.NullOr(
  Schema.Struct({
    branchNamingMode: Schema.optionalKey(Schema.NullOr(BranchNamingModeValue)),
    branchNamePrefix: Schema.optionalKey(Schema.NullOr(Schema.String)),
    branchNameInstructions: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
);
export type ProjectBranchNamingValue = typeof ProjectBranchNamingValue.Type;

export const CleanupRulesPatchValue = Schema.Struct({
  worktreeKeepWhen: Schema.optionalKey(WorktreeKeepWhenValue),
  worktreeAfterDays: Schema.optionalKey(
    Schema.NullOr(
      Schema.Int.check(
        Schema.isGreaterThanOrEqualTo(1),
        Schema.isLessThanOrEqualTo(MAX_CLEANUP_DAYS),
      ),
    ),
  ),
  worktreeSettledAfterDays: Schema.optionalKey(
    Schema.NullOr(
      Schema.Int.check(
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(MAX_CLEANUP_DAYS),
      ),
    ),
  ),
  worktreeOnMerge: Schema.optionalKey(Schema.Boolean),
  worktreeOnDelete: Schema.optionalKey(Schema.Boolean),
  worktreeUnchanged: Schema.optionalKey(Schema.Boolean),
});
export type CleanupRulesPatchValue = typeof CleanupRulesPatchValue.Type;

export const ProjectStorageCleanupValue = Schema.Union([
  Schema.Struct({ mode: Schema.Literal("inherit") }),
  Schema.Struct({ mode: Schema.Literal("off") }),
  Schema.Struct({
    mode: Schema.Literal("custom"),
    rules: Schema.optionalKey(CleanupRulesPatchValue),
  }),
]);
export type ProjectStorageCleanupValue = typeof ProjectStorageCleanupValue.Type;

export const ReviewTemplateSaveValue = Schema.Struct({
  replaces: Schema.optionalKey(NonEmptyText),
  template: ReviewTemplate,
});
export type ReviewTemplateSaveValue = typeof ReviewTemplateSaveValue.Type;

export const ReviewTemplateDeleteValue = Schema.Struct({
  name: NonEmptyText,
});
export type ReviewTemplateDeleteValue = typeof ReviewTemplateDeleteValue.Type;

export const AutoUpdatePatchValue = Schema.Struct({
  engine: Schema.optionalKey(Schema.Boolean),
  providers: Schema.optionalKey(Schema.Boolean),
});
export type AutoUpdatePatchValue = typeof AutoUpdatePatchValue.Type;

export const SettingChangeWrite = Schema.Union([
  Schema.Struct({
    scope: Schema.Literal("board"),
    key: Schema.Literal("roleTarget"),
    value: SettingRoleTargetValue,
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("board"),
    key: Schema.Literal("autoRouting"),
    value: Schema.NullOr(Schema.Boolean),
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("board"),
    key: Schema.Literal("builderCap"),
    value: Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(MIN_BUILDER_CAP),
      Schema.isLessThanOrEqualTo(MAX_BUILDER_CAP),
    ),
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("board"),
    key: Schema.Literal("preferCloud"),
    value: Schema.Boolean,
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("board"),
    key: Schema.Literal("cloudBuilderCap"),
    value: Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(MIN_BUILDER_CAP),
      Schema.isLessThanOrEqualTo(MAX_CLOUD_BUILDER_CAP),
    ),
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("board"),
    key: Schema.Literal("antigravityProject"),
    value: Schema.NullOr(AntigravityProject),
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("board"),
    key: Schema.Literal("reviewTemplate"),
    value: Schema.NullOr(NonEmptyText),
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("project"),
    key: Schema.Literal("branchNaming"),
    value: ProjectBranchNamingValue,
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("project"),
    key: Schema.Literal("storageCleanup"),
    value: ProjectStorageCleanupValue,
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("app"),
    key: Schema.Literal("branchNaming"),
    value: AppBranchNamingValue,
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("app"),
    key: Schema.Literal("worktreesDirectory"),
    value: Schema.String,
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("app"),
    key: Schema.Literal("storageCleanup"),
    value: CleanupRulesPatchValue,
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("app"),
    key: Schema.Literal("enableProviderUpdateChecks"),
    value: Schema.Boolean,
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("app"),
    key: Schema.Literal("textGenerationModelSelection"),
    value: TextModelSelectionValue,
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("app"),
    key: Schema.Literal("sourceControlWriterModelSelection"),
    value: Schema.NullOr(TextModelSelectionValue),
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("app"),
    key: Schema.Literal("roleDefault"),
    value: SettingRoleTargetValue,
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("app"),
    key: Schema.Literal("autoRoutingDefault"),
    value: Schema.Boolean,
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("app"),
    key: Schema.Literal("defaultOrchestrator"),
    value: Schema.NullOr(DefaultOrchestratorValue),
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("app"),
    key: Schema.Literal("ticketSkill"),
    value: Schema.NullOr(TicketSkill),
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("app"),
    key: Schema.Literal("reviewTemplateSave"),
    value: ReviewTemplateSaveValue,
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("app"),
    key: Schema.Literal("reviewTemplateDelete"),
    value: ReviewTemplateDeleteValue,
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("app"),
    key: Schema.Literal("autoUpdate"),
    value: AutoUpdatePatchValue,
    reason: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    scope: Schema.Literal("app"),
    key: Schema.Literal("appPrereleases"),
    value: Schema.Boolean,
    reason: Schema.optionalKey(Schema.String),
  }),
]);
export type SettingChangeWrite = typeof SettingChangeWrite.Type;

export type SettingPolicyKey = SettingChangeWrite extends infer W
  ? W extends { readonly scope: infer S extends string; readonly key: infer K extends string }
    ? `${S}.${K}`
    : never
  : never;

export const SETTING_META = {
  "board.roleTarget": { tier: "auto", owner: "board" },
  "board.autoRouting": { tier: "auto", owner: "board" },
  "board.builderCap": { tier: "approve", owner: "board" },
  "board.preferCloud": { tier: "approve", owner: "board" },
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

export const SETTING_TRUST_TIER = Object.fromEntries(
  Object.entries(SETTING_META).map(([key, meta]) => [key, meta.tier]),
) as { readonly [K in SettingPolicyKey]: (typeof SETTING_META)[K]["tier"] };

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
  return `${write.scope}.${write.key}` as SettingPolicyKey;
}

export function settingOwner(write: SettingChangeWrite): SettingOwner {
  return SETTING_META[settingPolicyKey(write)].owner;
}

export function settingTrustTier(write: AnySettingChangeWrite): SettingTrustTier {
  if (isRejectedSettingWrite(write)) return "forbidden";
  return SETTING_META[settingPolicyKey(write)].tier;
}

/**
 * Mobile approves all `board` and `engine` Tier 2 items directly. Desktop-local items (`local-state.json`)
 * and unsynced custom `board.reviewTemplate` names must be approved on desktop.
 */
export function isApprovableOnMobile(
  write: AnySettingChangeWrite,
  knownCustomTemplates: ReadonlyArray<string> = [],
): boolean {
  if (isRejectedSettingWrite(write)) return false;
  const meta = SETTING_META[settingPolicyKey(write)];
  if (meta.tier !== "approve" || meta.owner === "desktop") return false;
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

/**
 * Validates `app.worktreesDirectory` against traversal, hidden/dot segments (`~/.ssh`, `~/.t3`),
 * shell metacharacters, UNC/relative/Windows drive paths, bare `/` or `~`, and OS system roots.
 */
export function validateWorktreesDirectory(raw: string): string | null {
  const path = raw.trim();
  if (path === "") return null;
  if (path.length > MAX_WORKTREES_DIR_LENGTH) {
    return `worktreesDirectory must be at most ${MAX_WORKTREES_DIR_LENGTH} characters`;
  }
  if (UNSAFE_PATH_CHARS.test(path)) {
    return "worktreesDirectory contains forbidden control or shell characters";
  }
  if (path.includes("\\") || path.startsWith("//") || WINDOWS_DRIVE_PREFIX.test(path)) {
    return "worktreesDirectory must be a POSIX absolute or ~/ path without UNC or drive prefixes";
  }
  const isHome = path.startsWith("~/");
  const isAbs = path.startsWith("/");
  if (!isHome && !isAbs) {
    return "worktreesDirectory must be empty or start with / or ~/";
  }
  const rest = isHome ? path.slice(2) : path.slice(1);
  const segments = rest.split("/").filter((segment) => segment !== "");
  if (segments.length === 0) {
    return "worktreesDirectory cannot target root / or bare ~";
  }
  for (const segment of segments) {
    if (segment.startsWith(".")) {
      return `worktreesDirectory cannot contain hidden or traversal segment "${segment}"`;
    }
  }
  if (isAbs) {
    const first = segments[0]?.toLowerCase() ?? "";
    if (FORBIDDEN_SYSTEM_ROOTS.has(first)) {
      return `worktreesDirectory cannot target system directory /${first}`;
    }
  }
  return null;
}

export function validateBranchPrefix(raw: string): string | null {
  const prefix = raw.trim();
  if (prefix === "") return null;
  if (prefix.length > MAX_BRANCH_PREFIX_LENGTH) {
    return `branchNamePrefix must be at most ${MAX_BRANCH_PREFIX_LENGTH} characters`;
  }
  if (CONTROL_CHARS.test(prefix) || /\s/.test(prefix)) {
    return "branchNamePrefix must not contain whitespace or control characters";
  }
  if (prefix.includes("..") || prefix.startsWith("/") || prefix.startsWith(".")) {
    return "branchNamePrefix is not a valid git branch prefix";
  }
  if (!BRANCH_PREFIX_PATTERN.test(prefix)) {
    return "branchNamePrefix contains characters not allowed in git branch prefixes";
  }
  return null;
}

function validateBranchInstructions(raw: string): string | null {
  const text = raw.trim();
  if (text.length > MAX_BRANCH_INSTRUCTIONS_LENGTH) {
    return `branchNameInstructions must be at most ${MAX_BRANCH_INSTRUCTIONS_LENGTH} characters`;
  }
  if (INSTRUCTIONS_CONTROL_CHARS.test(text)) {
    return "branchNameInstructions contains forbidden control characters";
  }
  return null;
}

export function validateCleanupRules(rules: CleanupRulesPatchValue): string | null {
  const hasAny =
    rules.worktreeKeepWhen !== undefined ||
    rules.worktreeAfterDays !== undefined ||
    rules.worktreeSettledAfterDays !== undefined ||
    rules.worktreeOnMerge !== undefined ||
    rules.worktreeOnDelete !== undefined ||
    rules.worktreeUnchanged !== undefined;
  if (!hasAny) return "storageCleanup patch must specify at least one rule";
  if (
    rules.worktreeAfterDays !== undefined &&
    rules.worktreeAfterDays !== null &&
    (!Number.isInteger(rules.worktreeAfterDays) ||
      rules.worktreeAfterDays < 1 ||
      rules.worktreeAfterDays > MAX_CLEANUP_DAYS)
  ) {
    return `worktreeAfterDays must be null or an integer between 1 and ${MAX_CLEANUP_DAYS}`;
  }
  if (
    rules.worktreeSettledAfterDays !== undefined &&
    rules.worktreeSettledAfterDays !== null &&
    (!Number.isInteger(rules.worktreeSettledAfterDays) ||
      rules.worktreeSettledAfterDays < 0 ||
      rules.worktreeSettledAfterDays > MAX_CLEANUP_DAYS)
  ) {
    return `worktreeSettledAfterDays must be null or an integer between 0 and ${MAX_CLEANUP_DAYS}`;
  }
  return null;
}

function describeBranchNamingPatch(
  value: AppBranchNamingValue | NonNullable<ProjectBranchNamingValue>,
): string {
  const parts: string[] = [];
  if (value.branchNamingMode !== undefined) {
    parts.push(`mode=${value.branchNamingMode === null ? "inherit" : value.branchNamingMode}`);
  }
  if (value.branchNamePrefix !== undefined) {
    parts.push(
      `prefix=${value.branchNamePrefix === null ? "inherit" : JSON.stringify(value.branchNamePrefix.trim())}`,
    );
  }
  if (value.branchNameInstructions !== undefined) {
    parts.push(
      `instructions=${value.branchNameInstructions === null ? "inherit" : JSON.stringify(value.branchNameInstructions.trim())}`,
    );
  }
  return parts.join(", ");
}

function describeCleanupRules(rules: CleanupRulesPatchValue): string {
  const parts: string[] = [];
  if (rules.worktreeKeepWhen !== undefined) parts.push(`keepWhen=${rules.worktreeKeepWhen}`);
  if (rules.worktreeAfterDays !== undefined) {
    parts.push(`afterDays=${rules.worktreeAfterDays === null ? "off" : rules.worktreeAfterDays}`);
  }
  if (rules.worktreeSettledAfterDays !== undefined) {
    parts.push(
      `settledAfterDays=${rules.worktreeSettledAfterDays === null ? "off" : rules.worktreeSettledAfterDays}`,
    );
  }
  if (rules.worktreeOnMerge !== undefined)
    parts.push(`onMerge=${rules.worktreeOnMerge ? "on" : "off"}`);
  if (rules.worktreeOnDelete !== undefined) {
    parts.push(`onDelete=${rules.worktreeOnDelete ? "on" : "off"}`);
  }
  if (rules.worktreeUnchanged !== undefined) {
    parts.push(`unchanged=${rules.worktreeUnchanged ? "on" : "off"}`);
  }
  return parts.join(", ");
}

function describeTextModel(value: TextModelSelectionValue): string {
  return `${value.instanceId} / ${value.model}${value.effort === undefined ? "" : `, ${value.effort}`}`;
}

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
    case "reviewTemplateSave": {
      const { replaces, template } = write.value;
      const action = replaces === undefined ? "create" : `update "${replaces}" ->`;
      const checks = template.checks?.join(", ") || "none";
      const authors = template.authorChecks.join(", ") || "none";
      const lanes =
        template.lanes
          .map(
            (lane) =>
              `${lane.skill}${lane.mode === undefined ? "" : ` (${lane.mode})`}: ${lane.runsWhen}`,
          )
          .join("; ") || "none";
      return `app.reviewTemplateSave: ${action} "${template.name}" (author checks: ${authors}; lanes: ${lanes}; quality checks: ${checks})`;
    }
    case "reviewTemplateDelete":
      return `app.reviewTemplateDelete -> delete "${write.value.name}"`;
    case "autoUpdate": {
      const parts: string[] = [];
      if (write.value.engine !== undefined)
        parts.push(`engine=${write.value.engine ? "on" : "off"}`);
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
      return {
        ok: false,
        tier,
        reason: `unknown review template "${write.value}"`,
      };
    }
  } else if (write.key === "ticketSkill" && write.value !== null) {
    if (!context.knownTicketSkills.includes(write.value.name)) {
      return {
        ok: false,
        tier,
        reason: `unknown ticket skill "${write.value.name}"`,
      };
    }
  } else if (write.key === "worktreesDirectory") {
    const pathProblem = validateWorktreesDirectory(write.value);
    if (pathProblem !== null) {
      return { ok: false, tier: "forbidden", reason: pathProblem };
    }
  } else if (write.key === "branchNaming") {
    if (write.value !== null) {
      const hasAny =
        write.value.branchNamingMode !== undefined ||
        write.value.branchNamePrefix !== undefined ||
        write.value.branchNameInstructions !== undefined;
      if (!hasAny) {
        return {
          ok: false,
          tier,
          reason: `${write.scope}.branchNaming requires at least one field`,
        };
      }
      if (typeof write.value.branchNamePrefix === "string") {
        const prefixProblem = validateBranchPrefix(write.value.branchNamePrefix);
        if (prefixProblem !== null) return { ok: false, tier, reason: prefixProblem };
      }
      if (typeof write.value.branchNameInstructions === "string") {
        const instProblem = validateBranchInstructions(write.value.branchNameInstructions);
        if (instProblem !== null) return { ok: false, tier, reason: instProblem };
      }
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
