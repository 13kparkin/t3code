import { BOARD_FILE, BOARDS_DIR, cloudSettings } from "@agent-board/app/domain/board";
import { REGISTRY_FILE } from "@agent-board/app/domain/roleRegistry";
import {
  MAX_BUILDER_CAP,
  MAX_CLOUD_BUILDER_CAP,
  suggestedBuilders,
} from "@agent-board/app/domain/builderCap";
import { COLORS, PALETTE } from "@agent-board/app/theme/tokens";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext, useState } from "react";
import { Switch, View } from "react-native";

import { AppText } from "../AppText";
import { engineFiles, serverEnvironment, writeEngineFile } from "../connection/engine";
import { forYouEngine } from "../state/threads";
import { styles } from "../styles";
import type { ShownBoard } from "./BoardFrame";
import {
  type BuilderFields,
  cannotOrchestrateCloud,
  NEEDS_CLOUD_ORCHESTRATOR,
  updateBuilders,
} from "./builders";
import { CapStepper } from "./CapStepper";
import { boardListAtom } from "./files";
import { useOrchestratorDriver } from "./useOrchestratorDriver";

/** Where the board's agents run and the two caps, saved to `board.json` as the desktop's orchestrator card saves them. */
export function BuilderControls({
  choice,
  builders,
  cloud,
}: {
  choice: ShownBoard;
  builders: number;
  cloud: { readonly live: number; readonly unknown: number };
}) {
  const registry = useContext(RegistryContext);
  const { environmentId, workspaceRoot: cwd } = choice.project;
  const { board, folder } = choice.listed;
  const settings = cloudSettings(board);
  const driver = useOrchestratorDriver(choice);
  const host = useAtomValue(serverEnvironment.hostResources({ environmentId, input: {} }));
  const providers = useAtomValue(serverEnvironment.configValueAtom(environmentId))?.providers;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (change: (current: typeof board) => BuilderFields) => {
    const relativePath = `${BOARDS_DIR}/${folder}/${BOARD_FILE}`;
    const registryPath = `${BOARDS_DIR}/${folder}/roles/${REGISTRY_FILE}`;
    setSaving(true);
    const files = engineFiles(registry, environmentId);
    const failure = await updateBuilders(
      {
        read: () => files.read(cwd, relativePath),
        write: (contents) =>
          writeEngineFile(registry, environmentId, { cwd, relativePath, contents }),
        readRegistry: () => files.read(cwd, registryPath),
        writeRegistry: (contents) =>
          writeEngineFile(registry, environmentId, { cwd, relativePath: registryPath, contents }),
        drivers:
          providers === undefined
            ? null
            : Object.fromEntries(providers.map((entry) => [entry.instanceId, entry.driver])),
        tell: (threadId, text) =>
          forYouEngine(registry, environmentId, threadId).message(async () => text),
      },
      change,
    );
    registry.refresh(boardListAtom);
    setError(failure);
    setSaving(false);
  };
  const blocked = cannotOrchestrateCloud(driver);
  return (
    <View style={styles.builderControls}>
      <View style={styles.builderRow}>
        <AppText style={styles.fill}>Prefer cloud</AppText>
        <Switch
          accessibilityLabel="Prefer cloud"
          accessibilityRole="switch"
          value={settings.preferCloud}
          disabled={saving || (blocked && !settings.preferCloud)}
          onValueChange={(preferCloud) => void save(() => ({ preferCloud }))}
          trackColor={{ false: COLORS.line, true: PALETTE["emerald-500"] }}
          thumbColor={COLORS.fg}
        />
      </View>
      {blocked && (
        <AppText style={[styles.small, styles.faint, styles.alignEnd]}>
          {NEEDS_CLOUD_ORCHESTRATOR}
        </AppText>
      )}
      <View style={styles.builderRow}>
        <AppText style={styles.fill}>
          Cloud builders
          {cloud.unknown > 0 && <AppText style={styles.warn}> · {cloud.unknown} unknown</AppText>}
        </AppText>
        <CapStepper
          label="Cloud builder cap"
          count={cloud.live}
          cap={settings.cloudBuilderCap}
          max={MAX_CLOUD_BUILDER_CAP}
          disabled={saving}
          onStep={(by) =>
            void save((current) => ({
              cloudBuilderCap: cloudSettings(current).cloudBuilderCap + by,
            }))
          }
        />
      </View>
      <View style={styles.builderRow}>
        <AppText style={styles.fill}>Local builders</AppText>
        <CapStepper
          label="Local builder cap"
          count={builders}
          cap={board.builderCap}
          max={MAX_BUILDER_CAP}
          disabled={saving}
          onStep={(by) => void save((current) => ({ builderCap: current.builderCap + by }))}
        />
      </View>
      {host._tag === "Success" && (
        <AppText style={[styles.small, styles.faint, styles.alignEnd]}>
          suggested local max {suggestedBuilders(host.value)}
        </AppText>
      )}
      {error !== null && (
        <AppText accessibilityRole="alert" style={[styles.small, styles.error]}>
          {error}
        </AppText>
      )}
    </View>
  );
}
