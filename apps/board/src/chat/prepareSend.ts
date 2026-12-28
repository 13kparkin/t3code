import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { AtomRegistry } from "effect/reactivity";

import { ORCHESTRATOR_MODE } from "../orchestrator/launch";
import { modelSelectionOf, type PickableInstance, selectionOf } from "../providers/providers";
import { uploadAttachments } from "./attachmentUploads";
import { ensureOrchestratorInstance } from "../state/orchestrator";
import { attachmentInputs } from "./attachments";
import type { ChatSubject } from "./chatSubject";
import type { PendingSend } from "./timeline";

export async function prepareSend(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  pending: PendingSend,
  instances: ReadonlyArray<PickableInstance>,
  thread: { readonly modelSelection: ModelSelection; readonly runtimeMode: RuntimeMode },
  busy: boolean,
  kind: ChatSubject["kind"],
  ensureInstance: typeof ensureOrchestratorInstance = ensureOrchestratorInstance,
): Promise<
  | {
      selection: ModelSelection | null;
      standing: string | null;
      runtimeMode: RuntimeMode | null;
      attachments: ChatAttachment[];
    }
  | { error: string }
> {
  let selection: ModelSelection | null = null;
  // Rules a provider without launch arguments needs in the message that moves the thread onto it.
  let standing: string | null = null;
  // Null when the mode stays, so the caller knows whether to change it.
  let runtimeMode: RuntimeMode | null = null;
  const picked = selectionOf(instances, pending.shown);
  const base = modelSelectionOf(instances, pending.shown);
  // A free agent stays on the plain instance it picked, with no orchestrator rules and its own mode.
  if (kind === "agent") {
    if (pending.overridden) selection = base;
  } else if (picked !== null && base !== null) {
    try {
      const target = await ensureInstance(registry, environmentId, picked);
      if (pending.overridden || target.instanceId !== thread.modelSelection.instanceId) {
        selection = { ...base, instanceId: ProviderInstanceId.make(target.instanceId) };
      }
      if (target.instanceId !== thread.modelSelection.instanceId) {
        standing = target.standing;
        if (thread.runtimeMode !== ORCHESTRATOR_MODE) {
          if (busy) return { error: "Stop the turn before switching provider." };
          runtimeMode = ORCHESTRATOR_MODE;
        }
      }
    } catch (failure) {
      return { error: failure instanceof Error ? failure.message : String(failure) };
    }
  }
  if (pending.files.length === 0) return { selection, standing, runtimeMode, attachments: [] };
  const checked = attachmentInputs(pending.files);
  if ("error" in checked) return { error: checked.error };
  try {
    const attachments = await uploadAttachments(
      registry,
      environmentId,
      pending.files,
      checked.inputs,
    );
    return { selection, standing, runtimeMode, attachments };
  } catch (failure) {
    return { error: failure instanceof Error ? failure.message : String(failure) };
  }
}
