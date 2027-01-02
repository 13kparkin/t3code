import { BOARD_FILE, BOARDS_DIR, cloudSettings } from "@agent-board/app/domain/board";
import {
  isReviewTemplateOff,
  pickTemplate,
  REVIEW_TEMPLATE_OFF,
  REVIEW_TEMPLATE_OFF_LABEL,
  SHIPPED_TEMPLATES,
  SYSTEM_TEMPLATE,
} from "@agent-board/app/domain/reviewTemplate";
import {
  cannotOrchestrateCloud,
  NEEDS_CLOUD_ORCHESTRATOR,
  REGISTRY_FILE,
} from "@agent-board/app/domain/roleRegistry";
import {
  MAX_BUILDER_CAP,
  MAX_CLOUD_BUILDER_CAP,
  suggestedBuilders,
} from "@agent-board/app/domain/builderCap";
import { roleContext } from "@agent-board/app/orchestrator/boardRoles";
import { COLORS, PALETTE } from "@agent-board/app/theme/tokens";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext, useState } from "react";
import { Switch, View } from "react-native";

import { AppText } from "../AppText";
import {
  engineFiles,
  engineProvidersAtom,
  environmentSnapshot,
  serverEnvironment,
  writeEngineFile,
} from "../connection/engine";
import {
  renderAndWriteRegistry,
  saveBoardReviewTemplate,
  syncSupervisorBundle,
} from "../settings/roles/writeRoles";
import { SelectSheet } from "../settings/ui/SelectSheet";
import { forYouEngine } from "../state/threads";
import { styles } from "../styles";
import type { ShownBoard } from "./BoardFrame";
import { boardQueueKey, serializePerBoard } from "./boardWrites";
import { type BoardFileIo, type BuilderFields, updateBuilders } from "./builders";
import { CapStepper } from "./CapStepper";
import { boardListAtom, projectReviewTemplatesAtom } from "./files";
import { useOrchestratorDriver } from "./useOrchestratorDriver";

/** Where the board's agents run and the two caps, saved to `board.json` as the desktop's orchestrator card saves them. */
export function BuilderControls({
  choice,
  builders,
  supervisors,
  cloud,
}: {
  choice: ShownBoard;
  builders: number;
  supervisors: number;
  cloud: { readonly live: number; readonly unknown: number };
}) {
  const registry = useContext(RegistryContext);
  const { environmentId, workspaceRoot: cwd } = choice.project;
  const { board, folder } = choice.listed;
  const settings = cloudSettings(board);
  const driver = useOrchestratorDriver(choice);
  const host = useAtomValue(serverEnvironment.hostResources({ environmentId, input: {} }));
  const providers = useAtomValue(serverEnvironment.configValueAtom(environmentId))?.providers;
  const engineProviders = useAtomValue(engineProvidersAtom);
  const threads = useAtomValue(environmentSnapshot(environmentId))?.threads;
  const customTemplates = useAtomValue(projectReviewTemplatesAtom(cwd));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reviewValue = isReviewTemplateOff(board.reviewTemplate)
    ? REVIEW_TEMPLATE_OFF
    : (pickTemplate(board.reviewTemplate, customTemplates)?.name ?? SYSTEM_TEMPLATE.name);
  const reviewOptions = [
    {
      value: REVIEW_TEMPLATE_OFF,
      title: REVIEW_TEMPLATE_OFF_LABEL,
      description: "Disable author checks, reviewer lanes, and quality gates",
    },
    ...SHIPPED_TEMPLATES.map((template) => ({ value: template.name, title: template.name })),
    ...customTemplates.map((template) => ({ value: template.name, title: template.name })),
  ];
  const saveReview = async (value: string) => {
    setSaving(true);
    setError(null);
    const nextName =
      value === SYSTEM_TEMPLATE.name
        ? undefined
        : value === REVIEW_TEMPLATE_OFF
          ? REVIEW_TEMPLATE_OFF
          : value;
    const failure = await saveBoardReviewTemplate(
      registry,
      { project: choice.project, folder },
      nextName,
      customTemplates,
    );
    setError(failure);
    setSaving(false);
  };
  const save = async (change: (current: typeof board) => BuilderFields) => {
    const relativePath = `${BOARDS_DIR}/${folder}/${BOARD_FILE}`;
    const registryPath = `${BOARDS_DIR}/${folder}/roles/${REGISTRY_FILE}`;
    setSaving(true);
    const files = engineFiles(registry, environmentId);
    const io: BoardFileIo = {
      read: () => files.read(cwd, relativePath),
      write: (contents) =>
        writeEngineFile(registry, environmentId, { cwd, relativePath, contents }),
      readRegistry: () => files.read(cwd, registryPath),
      writeRegistry: (contents) =>
        writeEngineFile(registry, environmentId, { cwd, relativePath: registryPath, contents }),
      boardDir: `${cwd}/${BOARDS_DIR}/${folder}`,
      syncSupervisorFiles: () =>
        syncSupervisorBundle(registry, { project: choice.project, folder }),
      rewriteRegistry: (saved) =>
        renderAndWriteRegistry(
          registry,
          { project: choice.project, folder },
          saved,
          roleContext(engineProviders, threads, saved.orchestratorThreadId),
          engineProviders,
        ),
      drivers:
        providers === undefined
          ? null
          : Object.fromEntries(providers.map((entry) => [entry.instanceId, entry.driver])),
      tell: (threadId, text) =>
        forYouEngine(registry, environmentId, threadId).message(async () => text),
    };
    const failure = await serializePerBoard(
      boardQueueKey({ project: choice.project, folder }),
      () => updateBuilders(io, change),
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
        <AppText style={styles.fill}>Supervisors</AppText>
        <Switch
          accessibilityLabel="Supervisors"
          accessibilityRole="switch"
          value={board.supervisors === true}
          disabled={saving}
          onValueChange={(next) => void save(() => ({ supervisors: next }))}
          trackColor={{ false: COLORS.line, true: PALETTE["emerald-500"] }}
          thumbColor={COLORS.fg}
        />
      </View>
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
        <AppText style={styles.fill}>
          Local builders
          {supervisors > 0 && <AppText style={styles.faint}> · {supervisors} sup</AppText>}
        </AppText>
        <CapStepper
          label="Local builder cap"
          count={builders}
          cap={board.builderCap}
          max={MAX_BUILDER_CAP}
          disabled={saving}
          onStep={(by) => void save((current) => ({ builderCap: current.builderCap + by }))}
        />
      </View>
      <View style={styles.builderRow}>
        <AppText style={styles.shrink}>Review template</AppText>
        <View style={styles.builderPicker}>
          <SelectSheet
            label="Review template"
            value={reviewValue}
            options={reviewOptions}
            disabled={saving}
            onChange={(value) => void saveReview(value)}
          />
        </View>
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
