import type { PickerValue } from "@agent-board/app/domain/picker";
import { baseInstanceId } from "@agent-board/app/domain/orchestratorInstanceId";
import {
  modelSelectionOf,
  NO_PICK,
  type PickableInstance,
  pickOf,
} from "@agent-board/app/providers/providers";
import { type ModelSelection, ProviderInstanceId } from "@t3tools/contracts";

export const SWITCH_PROVIDER_BLOCKED =
  "This thread does not support switching providers after it has started. Start a new thread to use this model.";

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
}):
  | { readonly ok: true; readonly value: PickerValue }
  | { readonly ok: false; readonly error: string } {
  if (input.stayOnInstanceId !== null && input.next.instanceId !== input.stayOnInstanceId) {
    return { ok: false, error: SWITCH_PROVIDER_BLOCKED };
  }
  return { ok: true, value: input.next };
}

export function overrideModelSelection(
  instances: ReadonlyArray<PickableInstance>,
  override: PickerValue | null,
): ModelSelection | null {
  return override === null ? null : modelSelectionOf(instances, override);
}
