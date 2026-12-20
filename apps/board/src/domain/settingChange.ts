import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { AntigravityProject, type Board, withAntigravityProject, withRoleTarget } from "./board";
import { MAX_BUILDER_CAP, MAX_CLOUD_BUILDER_CAP, MIN_BUILDER_CAP } from "./builderCap";
import { isBoardInstance } from "./orchestratorInstanceId";
import { TicketSkill } from "./ticketSkill";

export const SETTING_TRUST_TIERS = ["auto", "approve", "forbidden"] as const;
export type SettingTrustTier = (typeof SETTING_TRUST_TIERS)[number];

export const MAX_AUTO_CHANGES_PER_MINUTE = 5;
export const AUTO_RATE_WINDOW_MS = 60_000;

const NonEmptyText = Schema.String.check(Schema.isNonEmpty());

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
]);
export type SettingChangeWrite = typeof SettingChangeWrite.Type;

export type SettingPolicyKey = SettingChangeWrite extends infer W
  ? W extends { readonly scope: infer S extends string; readonly key: infer K extends string }
    ? `${S}.${K}`
    : never
  : never;

export const SETTING_TRUST_TIER = {
  "board.roleTarget": "auto",
  "board.autoRouting": "auto",
  "board.builderCap": "approve",
  "board.preferCloud": "approve",
  "board.cloudBuilderCap": "approve",
  "board.antigravityProject": "approve",
  "board.reviewTemplate": "approve",
  "app.roleDefault": "approve",
  "app.autoRoutingDefault": "approve",
  "app.defaultOrchestrator": "approve",
  "app.ticketSkill": "approve",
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
  return write.scope === "board" ? `board.${write.key}` : `app.${write.key}`;
}

export function settingTrustTier(write: AnySettingChangeWrite): SettingTrustTier {
  if (isRejectedSettingWrite(write)) return "forbidden";
  return SETTING_TRUST_TIER[settingPolicyKey(write)];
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
  const isKnownKey = Object.hasOwn(SETTING_TRUST_TIER, setting);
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
      return `board.reviewTemplate -> ${write.value ?? "Review loop (default)"}`;
    case "defaultOrchestrator":
      return write.value === null
        ? "app.defaultOrchestrator -> built-in default"
        : `app.defaultOrchestrator -> ${write.value.instanceId} / ${write.value.model}, ${write.value.effort}`;
    case "ticketSkill":
      return write.value === null
        ? "app.ticketSkill -> create-ticket (default)"
        : `app.ticketSkill -> ${write.value.name}${write.value.projectSkill ? " (project skill)" : ""}`;
  }
}

export type SettingValidationResult =
  | {
      readonly ok: true;
      readonly tier: "auto" | "approve";
      readonly scope: "board" | "app";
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
  readonly knownReviewTemplates: ReadonlyArray<string>;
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
  const tier = SETTING_TRUST_TIER[settingPolicyKey(write)];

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
  } else if (write.key === "reviewTemplate" && write.value !== null) {
    if (!context.knownReviewTemplates.includes(write.value)) {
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
  }

  return {
    ok: true,
    tier,
    scope: write.scope,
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
      return { ...board, reviewTemplate: write.value };
    }
  }
}

export function pruneRateWindow(timestampsMs: ReadonlyArray<number>, nowMs: number): number[] {
  return timestampsMs.filter((ts) => nowMs - ts < AUTO_RATE_WINDOW_MS);
}

export function canApplyAutoChange(timestampsMs: ReadonlyArray<number>, nowMs: number): boolean {
  return pruneRateWindow(timestampsMs, nowMs).length < MAX_AUTO_CHANGES_PER_MINUTE;
}
