import * as Schema from "effect/Schema";

import { AntigravityProject } from "./board";
import { MAX_BUILDER_CAP, MAX_CLOUD_BUILDER_CAP, MIN_BUILDER_CAP } from "./builderCap";
import { ReviewTemplate } from "./reviewTemplate";
import { TicketSkill } from "./ticketSkill";

const MAX_BRANCH_PREFIX_LENGTH = 64;
const MAX_BRANCH_INSTRUCTIONS_LENGTH = 500;
const MAX_WORKTREES_DIR_LENGTH = 512;
const MAX_CLEANUP_DAYS = 3650;

const CONTROL_CHARS = /[\u0000-\u001f\u007f\u2028\u2029]/;
const INSTRUCTIONS_CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u2028\u2029]/;
const UNSAFE_PATH_CHARS = /[\u0000-\u001f\u007f\u2028\u2029`$;|&<>]/;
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
  "private",
  "system",
  "library",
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
    key: Schema.Literal("supervisors"),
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

export function validateBranchInstructions(raw: string): string | null {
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

export function describeBranchNamingPatch(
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

export function describeCleanupRules(rules: CleanupRulesPatchValue): string {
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
  if (rules.worktreeOnMerge !== undefined) {
    parts.push(`onMerge=${rules.worktreeOnMerge ? "on" : "off"}`);
  }
  if (rules.worktreeOnDelete !== undefined) {
    parts.push(`onDelete=${rules.worktreeOnDelete ? "on" : "off"}`);
  }
  if (rules.worktreeUnchanged !== undefined) {
    parts.push(`unchanged=${rules.worktreeUnchanged ? "on" : "off"}`);
  }
  return parts.join(", ");
}

export function describeReviewTemplateSave(value: ReviewTemplateSaveValue): string {
  const { replaces, template } = value;
  const action = replaces === undefined ? "create" : `update "${replaces}" ->`;
  const projectSkills = template.projectSkills ?? [];
  const projectSet = new Set(projectSkills);
  const tag = (name: string) => (projectSet.has(name) ? `${name} (project skill)` : name);
  const checks = template.checks?.join(", ") || "none";
  const authors = template.authorChecks.map(tag).join(", ") || "none";
  const lanes =
    template.lanes
      .map(
        (lane) =>
          `${tag(lane.skill)}${lane.mode === undefined ? "" : ` (${lane.mode})`}: ${lane.runsWhen}`,
      )
      .join("; ") || "none";
  const used = new Set([...template.authorChecks, ...template.lanes.map((lane) => lane.skill)]);
  const unlistedProjectSkills = projectSkills.filter((name) => !used.has(name));
  const extraProjectSkills =
    unlistedProjectSkills.length > 0 ? `; project skills: ${unlistedProjectSkills.join(", ")}` : "";
  return `app.reviewTemplateSave: ${action} "${template.name}" (author checks: ${authors}; lanes: ${lanes}; quality checks: ${checks}${extraProjectSkills})`;
}
