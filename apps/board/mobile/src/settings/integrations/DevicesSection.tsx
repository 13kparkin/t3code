import { failureText } from "@agent-board/app/settings/failureText";
import { deviceConfigureInput } from "@agent-board/app/settings/settingsModel";
import { RegistryContext } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { DeviceConfigureInput } from "@t3tools/contracts/device";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { useContext, useState } from "react";

import { AppText } from "../../AppText";
import { deviceEnvironment } from "../../connection/engine";
import { styles } from "../../styles";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SettingSwitch } from "../ui/SettingSwitch";

export function DevicesSection({
  environmentId,
  settings,
}: {
  environmentId: EnvironmentId;
  settings: ServerSettings;
}) {
  const registry = useContext(RegistryContext);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const configure = async (input: DeviceConfigureInput) => {
    setSaving(true);
    setError(null);
    const result = await runAtomCommand(
      registry,
      deviceEnvironment.configure,
      { environmentId, input },
      { reportFailure: false },
    );
    setSaving(false);
    if (result._tag === "Failure") setError(failureText(result));
  };

  return (
    <Section
      title="Devices"
      note="Simulators and emulators on the engine's machine. T3 shows the same values."
    >
      <Row
        title="Device hub"
        description="Lets the engine open simulators and emulators. Turning it off also turns off agent access."
        first
        control={
          <SettingSwitch
            label="Device hub"
            value={settings.enableDeviceSupport}
            disabled={saving}
            onChange={(enabled) => void configure(deviceConfigureInput("hub", enabled))}
          />
        }
      />
      <Row
        title="Agent device access"
        description="Agents can list, open and drive these devices."
        control={
          <SettingSwitch
            label="Agent device access"
            value={settings.enableAgentDeviceAccess}
            disabled={saving || !settings.enableDeviceSupport}
            onChange={(enabled) => void configure(deviceConfigureInput("agent", enabled))}
          />
        }
      >
        {error !== null && (
          <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
            {error}
          </AppText>
        )}
      </Row>
    </Section>
  );
}
