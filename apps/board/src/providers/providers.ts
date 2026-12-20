import { rankModelPickerSearch } from "@t3tools/client-runtime/model-search";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import {
  isReasoningSelect,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import {
  defaultInstanceIdForDriver,
  type ModelSelection,
  type ProviderAuthState,
  ProviderInstanceId,
  type ProviderOptionSelection,
  type ServerProvider,
} from "@t3tools/contracts";

import { isBoardInstance } from "../domain/orchestratorInstanceId";
import type { PickerValue } from "../domain/picker";

export interface OrchestratorSelection {
  readonly instanceId: string;
  readonly driver: string;
  readonly model: string;
  /** The model's options, such as its effort. */
  readonly options: ReadonlyArray<ProviderOptionSelection>;
}

export type SignInState = "signed-in" | "signed-out" | "unknown";

/** The model's reasoning control, with the levels the picker lists. */
export interface EffortControl {
  /** The option id a model selection carries the level under. */
  readonly id: string;
  readonly choices: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly defaultChoice: string | null;
}

export interface PickableModel {
  readonly slug: string;
  readonly name: string;
  readonly effort: EffortControl | null;
  /** The engine still runs it but marks it old; the picker lists it under Legacy, as T3's does. */
  readonly legacy: boolean;
  /** Set while a usage window that covers the model is used up, with when it resets if the engine says. */
  readonly usageOut: { readonly resetsAt: string | null } | null;
}

/** Where a new orchestrator starts: Claude Code on this model at this effort. */
export const DEFAULT_ORCHESTRATOR = { model: "claude-opus-5-5", effort: "medium" } as const;

/** A provider instance the engine reports, as the picker lists it. */
export interface PickableInstance {
  readonly instanceId: string;
  readonly driver: string;
  readonly name: string;
  readonly signIn: SignInState;
  /** The account the instance is signed in as. */
  readonly account: string | null;
  /** Whether the engine can run a sign-in for this instance, on the machine that runs T3. */
  readonly canSignIn: boolean;
  /** Why the instance cannot start an orchestrator, or null. */
  readonly unavailable: string | null;
  /** What the engine says about the instance, such as how to sign in outside T3. */
  readonly message: string | null;
  readonly models: ReadonlyArray<PickableModel>;
  /** Every model slug the instance runs. */
  readonly offered: ReadonlyArray<string>;
  readonly defaultModel: string | null;
}

export const NO_PICK: PickerValue = { instanceId: "", model: "", effort: "" };

function effortControl(model: ServerProvider["models"][number]): EffortControl | null {
  const descriptor = model.capabilities?.optionDescriptors?.find(isReasoningSelect);
  if (descriptor === undefined) return null;
  return {
    id: descriptor.id,
    choices: selectableProviderOptionChoices(descriptor).map(({ id, label }) => ({ id, label })),
    defaultChoice: descriptor.options.find((option) => option.isDefault === true)?.id ?? null,
  };
}

const CLAUDE_CODE = "Claude Code";

const SIGN_IN = {
  authenticated: "signed-in",
  unauthenticated: "signed-out",
  unknown: "unknown",
} as const satisfies Record<ServerProvider["auth"]["status"], SignInState>;

function isWindowExpired(resetsAt: string | undefined, nowMs: number): boolean {
  if (resetsAt === undefined) return false;
  const parsed = Date.parse(resetsAt);
  return !Number.isNaN(parsed) && parsed <= nowMs;
}

function usageOut(
  provider: ServerProvider,
  slug: string,
  nowMs: number,
): PickableModel["usageOut"] {
  const window = provider.usageLimits?.windows.find(
    (entry) =>
      entry.usedPercent >= 100 &&
      !isWindowExpired(entry.resetsAt, nowMs) &&
      (entry.modelIds === undefined || entry.modelIds.includes(slug)),
  );
  return window === undefined ? null : { resetsAt: window.resetsAt ?? null };
}

export function toPickable(provider: ServerProvider, nowMs = Date.now()): PickableInstance {
  const models = provider.models.toSorted(
    (left, right) => Number(left.isLegacy === true) - Number(right.isLegacy === true),
  );
  const isDefault = provider.instanceId === defaultInstanceIdForDriver(provider.driver);
  return {
    instanceId: provider.instanceId,
    driver: provider.driver,
    name:
      isDefault && provider.driver === "claudeAgent"
        ? CLAUDE_CODE
        : (provider.displayName ??
          (isDefault ? providerClients.get(provider.driver)?.label : undefined) ??
          provider.instanceId),
    signIn: SIGN_IN[provider.auth.status],
    account: provider.auth.email ?? provider.auth.label ?? null,
    canSignIn: provider.setup?.canAuthenticate === true,
    unavailable: !provider.installed
      ? "Not installed on the machine that runs T3"
      : provider.availability === "unavailable"
        ? (provider.unavailableReason ?? provider.message ?? "The engine cannot start it.")
        : null,
    message: provider.message ?? null,
    offered: provider.models.map((model) => model.slug),
    models: models.map((model) => ({
      slug: model.slug,
      name: model.name,
      effort: effortControl(model),
      legacy: model.isLegacy === true,
      usageOut: usageOut(provider, model.slug, nowMs),
    })),
    defaultModel: (models.find((model) => model.isDefault === true) ?? models[0])?.slug ?? null,
  };
}

/** The sign-in page to offer unless the step shows its own link, as browser and device codes do. */
export function signInPageUrl(
  auth: Pick<ProviderAuthState, "interaction" | "authorizationUrl"> | null,
): string | null {
  const step = auth?.interaction?.type;
  return step === "browser" || step === "deviceCode" ? null : (auth?.authorizationUrl ?? null);
}

const byInstanceId = (left: PickableInstance, right: PickableInstance) =>
  left.instanceId.localeCompare(right.instanceId);

/** Every enabled non-board provider instance the engine runs, with each one's sign-in state and models. */
export function pickableInstances(
  providers: ReadonlyArray<ServerProvider>,
  nowMs = Date.now(),
): ReadonlyArray<PickableInstance> {
  return providers
    .filter((provider) => provider.enabled && !isBoardInstance(provider.instanceId))
    .map((provider) => toPickable(provider, nowMs))
    .toSorted(byInstanceId);
}

export function textInstances(
  providers: ReadonlyArray<ServerProvider>,
  nowMs = Date.now(),
): ReadonlyArray<PickableInstance> {
  return providers
    .filter(
      (provider) =>
        provider.enabled &&
        !isBoardInstance(provider.instanceId) &&
        provider.supportsTextGeneration !== false,
    )
    .map((provider) => toPickable(provider, nowMs))
    .toSorted(byInstanceId);
}

export function selectionWarning(
  providers: ReadonlyArray<ServerProvider>,
  selection: ModelSelection,
): string | null {
  const provider = providers.find((entry) => entry.instanceId === selection.instanceId);
  if (provider === undefined) return `${selection.instanceId} is not an instance this engine runs.`;
  if (provider.availability === "unavailable") {
    return `${selection.instanceId}: ${provider.unavailableReason ?? provider.message ?? "the engine cannot start it."}`;
  }
  if (!provider.enabled) return `${selection.instanceId} is turned off.`;
  if (!provider.installed)
    return `${selection.instanceId} is not installed on the machine that runs T3.`;
  if (provider.supportsTextGeneration === false) {
    return `${selection.instanceId} cannot write text.`;
  }
  if (provider.auth.status === "unauthenticated") return `${selection.instanceId} is signed out.`;
  return null;
}

/** Whether an orchestrator can start on the instance now. An instance with an unknown sign-in is tried. */
export const canStart = (instance: PickableInstance) =>
  instance.unavailable === null && instance.signIn !== "signed-out";

export interface DefaultPick {
  readonly value: PickerValue;
  /** Why the default is not Claude Code on its usual model, or null. */
  readonly reason: string | null;
}

const instanceIsSignedIn = (instance: PickableInstance) =>
  instance.unavailable === null && instance.signIn === "signed-in";

/**
 * Where a new orchestrator starts. Claude Code on its default model at medium effort when a
 * signed-in Claude instance offers it. Otherwise the first signed-in instance on its default model,
 * with the reason shown under the picker.
 */
export function defaultPick(instances: ReadonlyArray<PickableInstance>): DefaultPick {
  const preferred = instances.find(
    (instance) =>
      instance.driver === "claudeAgent" &&
      instanceIsSignedIn(instance) &&
      instance.models.some((model) => model.slug === DEFAULT_ORCHESTRATOR.model),
  );
  if (preferred !== undefined) {
    return {
      value: {
        instanceId: preferred.instanceId,
        model: DEFAULT_ORCHESTRATOR.model,
        effort: DEFAULT_ORCHESTRATOR.effort,
      },
      reason: null,
    };
  }
  const fallback = instances.find(instanceIsSignedIn) ?? instances.find(canStart) ?? instances[0];
  if (fallback === undefined) return { value: NO_PICK, reason: null };
  const claude = instances.find((instance) => instance.driver === "claudeAgent");
  const why =
    claude === undefined
      ? "Claude Code is off."
      : instanceIsSignedIn(claude)
        ? `Claude Code does not offer ${DEFAULT_ORCHESTRATOR.model}.`
        : `Claude Code is ${claude.unavailable === null ? "signed out" : "not installed"}.`;
  return {
    value: { instanceId: fallback.instanceId, model: fallback.defaultModel ?? "", effort: "" },
    reason: `${why} Starting on ${fallback.name} instead.`,
  };
}

/** What a new orchestrator flow preselects: the Settings default while its instance is on, otherwise the built-in default with the reason shown. */
export function orchestratorPreset(
  instances: ReadonlyArray<PickableInstance>,
  saved: PickerValue | null,
): DefaultPick {
  if (saved === null) return defaultPick(instances);
  if (instances.some((instance) => instance.instanceId === saved.instanceId)) {
    return { value: saved, reason: null };
  }
  const fallback = defaultPick(instances);
  const name = instances.find(
    (instance) => instance.instanceId === fallback.value.instanceId,
  )?.name;
  return {
    value: fallback.value,
    reason:
      name === undefined
        ? `Your default, ${saved.instanceId}, is not on.`
        : `Your default, ${saved.instanceId}, is not on. Starting on ${name} instead.`,
  };
}

/** The user's pick while it names an instance that is on, otherwise the preset. */
export const resolvePick = (
  instances: ReadonlyArray<PickableInstance>,
  pick: PickerValue,
  preset: DefaultPick,
): PickerValue =>
  instances.some((instance) => instance.instanceId === pick.instanceId) ? pick : preset.value;

/** The effort control of the picked model, when the instance lists the model and it has one. */
export function effortOf(
  instances: ReadonlyArray<PickableInstance>,
  pick: PickerValue,
): EffortControl | null {
  const instance = instances.find((entry) => entry.instanceId === pick.instanceId);
  const model = pick.model.trim() || instance?.defaultModel;
  return instance?.models.find((entry) => entry.slug === model)?.effort ?? null;
}

/** The orchestrator's instance, model, and effort from the picker, with the typed model, or the default when it is empty. */
export function selectionOf(
  instances: ReadonlyArray<PickableInstance>,
  pick: PickerValue,
): OrchestratorSelection | null {
  const instance = instances.find((entry) => entry.instanceId === pick.instanceId);
  const model = pick.model.trim() || instance?.defaultModel;
  if (instance === undefined || !model) return null;
  const control = effortOf(instances, pick);
  const options: ReadonlyArray<ProviderOptionSelection> =
    control !== null && pick.effort !== "" ? [{ id: control.id, value: pick.effort }] : [];
  return {
    instanceId: instance.instanceId,
    driver: instance.driver,
    model,
    options,
  };
}

/** The picker's value for a thread's current model selection. */
export function pickOf(
  instances: ReadonlyArray<PickableInstance>,
  selection: ModelSelection,
): PickerValue {
  const instance = instances.find((entry) => entry.instanceId === selection.instanceId);
  const control = instance?.models.find((entry) => entry.slug === selection.model)?.effort;
  const chosen =
    control === null || control === undefined
      ? undefined
      : (selection.options ?? []).find((option) => option.id === control.id)?.value;
  return { instanceId: selection.instanceId, model: selection.model, effort: String(chosen ?? "") };
}

/** The model selection a turn goes out with, or null when the pick names no instance or model. */
export function modelSelectionOf(
  instances: ReadonlyArray<PickableInstance>,
  pick: PickerValue,
): ModelSelection | null {
  const selection = selectionOf(instances, pick);
  if (selection === null) return null;
  return {
    instanceId: ProviderInstanceId.make(selection.instanceId),
    model: selection.model,
    ...(selection.options.length > 0 ? { options: selection.options } : {}),
  };
}

/** The trigger's text: the model's name, then its effort. */
export function describePick(
  instances: ReadonlyArray<PickableInstance>,
  value: PickerValue,
): string {
  const instance = instances.find((entry) => entry.instanceId === value.instanceId);
  const name = instance?.models.find((model) => model.slug === value.model)?.name ?? value.model;
  const control = effortOf(instances, value);
  const level = value.effort || control?.defaultChoice;
  const label = control?.choices.find((choice) => choice.id === level)?.label;
  return label === undefined ? name : `${name} · ${label}`;
}

/** One model of one instance, as the picker's search lists it. */
export interface ModelRow {
  readonly instance: PickableInstance;
  readonly model: PickableModel;
}

/** Every instance's models ranked against the query by T3's own picker ranking. */
export const searchModels = (
  instances: ReadonlyArray<PickableInstance>,
  query: string,
): ReadonlyArray<ModelRow> =>
  rankModelPickerSearch(
    instances.flatMap((instance) => instance.models.map((model) => ({ instance, model }))),
    query,
    ({ instance, model }) => ({
      driverKind: instance.driver,
      providerDisplayName: instance.name,
      name: model.name,
      shortName: model.slug,
    }),
  );
