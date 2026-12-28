import type { PickerValue } from "@agent-board/app/domain/picker";
import {
  baseInstanceId,
  orchestratorInstanceId,
} from "@agent-board/app/domain/orchestratorInstanceId";
import {
  modelSelectionOf,
  NO_PICK,
  type PickableInstance,
  pickOf,
} from "@agent-board/app/providers/providers";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";

export const SWITCH_PROVIDER_BLOCKED =
  "This thread does not support switching providers after it has started. Start a new thread to use this model.";

export const MISSING_ORCHESTRATOR_INSTANCE =
  "This provider has no prepared orchestrator instance yet. Switch providers from the desktop app first.";

export function shownComposerPick(
  instances: ReadonlyArray<PickableInstance>,
  threadSelection: ModelSelection | null,
  override: PickerValue | null,
): PickerValue {
  if (override !== null) return override;
  if (threadSelection === null) return NO_PICK;
  return pickOf(instances, {
    ...threadSelection,
    instanceId: ProviderInstanceId.make(baseInstanceId(threadSelection.instanceId)),
  });
}

export function resolveComposerModelChange(input: {
  readonly next: PickerValue;
  readonly stayOnInstanceId: string | null;
  readonly threadInstanceId: string | null;
  readonly configuredInstanceIds: ReadonlySet<string>;
}):
  | { readonly ok: true; readonly value: PickerValue }
  | { readonly ok: false; readonly error: string } {
  if (input.stayOnInstanceId !== null && input.next.instanceId !== input.stayOnInstanceId) {
    return { ok: false, error: SWITCH_PROVIDER_BLOCKED };
  }
  const currentBase =
    input.threadInstanceId === null ? null : baseInstanceId(input.threadInstanceId);
  if (
    currentBase !== null &&
    input.next.instanceId !== currentBase &&
    !input.configuredInstanceIds.has(orchestratorInstanceId(input.next.instanceId))
  ) {
    return { ok: false, error: MISSING_ORCHESTRATOR_INSTANCE };
  }
  return { ok: true, value: input.next };
}

export function overrideModelSelection(
  instances: ReadonlyArray<PickableInstance>,
  override: PickerValue | null,
  threadInstanceId: string | null,
  configuredInstanceIds: ReadonlySet<string> = new Set(),
): ModelSelection | null {
  if (override === null) return null;
  const base = modelSelectionOf(instances, override);
  if (base === null) return null;
  if (threadInstanceId !== null && baseInstanceId(threadInstanceId) === override.instanceId) {
    return { ...base, instanceId: ProviderInstanceId.make(threadInstanceId) };
  }
  const orchestratorId = orchestratorInstanceId(override.instanceId);
  if (configuredInstanceIds.has(orchestratorId)) {
    return { ...base, instanceId: ProviderInstanceId.make(orchestratorId) };
  }
  return threadInstanceId === null ? base : null;
}
