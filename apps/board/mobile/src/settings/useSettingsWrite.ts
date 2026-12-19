import { failureText } from "@agent-board/app/settings/failureText";
import type { SaveStatus } from "@agent-board/app/settings/saveStatus";
import type { SettingsInput } from "@agent-board/app/settings/settingsModel";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { useContext, useState } from "react";

import { engineStatusAtom, serverEnvironment } from "../connection/engine";

/** Writes through the engine's `server.updateSettings`, which stores the patch and notifies every client. */
export function useSettingsWrite() {
  const registry = useContext(RegistryContext);
  const status = useAtomValue(engineStatusAtom);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>({ kind: "idle" });

  const save = async (input: SettingsInput) => {
    if (status.kind !== "connected") {
      setSaveStatus({ kind: "failed", message: "The engine is not connected yet." });
      return;
    }
    setSaveStatus({ kind: "saving" });
    const result = await runAtomCommand(
      registry,
      serverEnvironment.updateSettings,
      { environmentId: status.environmentId, input },
      { reportFailure: false },
    );
    setSaveStatus(
      result._tag === "Success"
        ? { kind: "saved" }
        : { kind: "failed", message: failureText(result) },
    );
  };

  return { status: saveStatus, save };
}
