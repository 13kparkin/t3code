import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { useContext, useState } from "react";

import { cloudSettings } from "../domain/board";
import { MAX_BUILDER_CAP, MAX_CLOUD_BUILDER_CAP, suggestedBuilders } from "../domain/builderCap";
import { Switch } from "../settings/controls/Switch";
import { setBoardBuilders } from "../state/boardCards";
import { serverEnvironment } from "../state/server";
import type { ValidBoard } from "../store/boardFiles";
import { BuilderCap } from "./BuilderCap";

/** Where the board's agents run and the two caps, saved to `board.json`. */
export function Builders({
  project,
  listed,
  builders,
  cloud,
  orchestratorDriver,
}: {
  project: EnvironmentProject;
  listed: ValidBoard;
  builders: number;
  cloud: { readonly live: number; readonly unknown: number };
  /** Null until the orchestrator's thread loads. */
  orchestratorDriver: string | null;
}) {
  const registry = useContext(RegistryContext);
  const host = useAtomValue(
    serverEnvironment.hostResources({ environmentId: project.environmentId, input: {} }),
  );
  const [error, setError] = useState<string | null>(null);
  const { board } = listed;
  const settings = cloudSettings(board);
  const save = (fields: Parameters<typeof setBoardBuilders>[3]) =>
    setBoardBuilders(registry, project, listed, fields);
  // RemoteTrigger is a Claude Code tool, so only a Claude orchestrator can start cloud runs.
  const notClaude = orchestratorDriver !== null && orchestratorDriver !== "claudeAgent";
  const row = "flex items-start justify-between gap-3";
  return (
    <div
      data-testid="builders-section"
      className="mt-3 flex flex-col gap-1 border-t border-line pt-2 text-muted"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className={row}>
        <span className="shrink-0">Prefer cloud</span>
        <Switch
          label="Prefer cloud"
          checked={settings.preferCloud}
          disabled={notClaude && !settings.preferCloud}
          onChange={(preferCloud) => void save({ preferCloud }).then(setError)}
        />
      </div>
      {notClaude && (
        <p data-testid="prefer-cloud-reason" className="text-right text-[11px] text-faint">
          Needs a Claude orchestrator
        </p>
      )}
      <div className={row}>
        <span className="shrink-0">
          Cloud builders
          {cloud.unknown > 0 && (
            <span data-testid="cloud-unknown" className="text-amber-300">
              {" "}
              · {cloud.unknown} unknown
            </span>
          )}
        </span>
        <BuilderCap
          label="Cloud builder cap"
          testId="cloud-builders"
          count={cloud.live}
          saved={settings.cloudBuilderCap}
          max={MAX_CLOUD_BUILDER_CAP}
          onSave={(cloudBuilderCap) => save({ cloudBuilderCap })}
        />
      </div>
      <div className={row}>
        <span className="shrink-0">Local builders</span>
        <BuilderCap
          label="Local builder cap"
          testId="builders"
          count={builders}
          saved={board.builderCap}
          max={MAX_BUILDER_CAP}
          onSave={(builderCap) => save({ builderCap })}
        />
      </div>
      {host._tag === "Success" && (
        <span data-testid="suggested-max" className="text-right text-[11px] text-faint">
          suggested local max {suggestedBuilders(host.value)}
        </span>
      )}
      {error !== null && (
        <p role="alert" className="text-[11px] break-words text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
