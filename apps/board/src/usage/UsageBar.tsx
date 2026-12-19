import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { RefreshCw } from "lucide-react";
import { Fragment, useContext, useState } from "react";

import { ProviderGlyph } from "./ProviderGlyph";
import { Tooltip } from "../ui/Tooltip";
import { engineEnvironmentIdAtom } from "../state/projects";
import { engineProvidersAtom } from "../state/server";
import { describeUsage, UNAVAILABLE_DASH } from "./usage";
import { limitsCommand } from "./limitsCommand";
import { IDLE, REFRESHING, refreshLimits, type RefreshState } from "./refreshLimits";
import { useUsageClock } from "./useUsageClock";

export function UsageBar() {
  const providers = useAtomValue(engineProvidersAtom);
  const now = useUsageClock();
  const usage = describeUsage(providers, now);
  const registry = useContext(RegistryContext);
  const environmentId = useAtomValue(engineEnvironmentIdAtom);
  const [refresh, setRefresh] = useState<RefreshState>(IDLE);
  const refreshing = refresh.phase === "refreshing";
  const refreshTip = refreshing
    ? "Refreshing usage limits…"
    : refresh.phase === "failed"
      ? `Could not refresh usage limits: ${refresh.message}`
      : "Refresh usage limits";
  const refreshNow = async () => {
    if (refreshing || environmentId === null) return;
    setRefresh(REFRESHING);
    setRefresh(await refreshLimits(environmentId, limitsCommand(registry)));
  };

  return (
    <footer
      aria-label="Usage"
      className="flex h-7 items-center gap-4 overflow-x-clip border-t border-line bg-sidebar px-3 text-xs text-muted"
    >
      <span>Used</span>
      {usage.map((provider) => (
        <span
          key={provider.instanceId}
          className="flex items-center gap-1.5 whitespace-nowrap"
          data-provider={provider.instanceId}
        >
          <ProviderGlyph driver={provider.driver} />
          {provider.segments.map((segment, index) => (
            <Fragment key={segment.key}>
              {index > 0 && <span aria-hidden>·</span>}
              <Tooltip text={segment.title}>
                <span
                  tabIndex={0}
                  className={segment.text === UNAVAILABLE_DASH ? "text-faint" : "text-fg"}
                >
                  {segment.text}
                </span>
              </Tooltip>
            </Fragment>
          ))}
        </span>
      ))}
      <Tooltip text={refreshTip}>
        <button
          type="button"
          aria-label="Refresh usage limits"
          aria-busy={refreshing}
          aria-disabled={refreshing}
          disabled={environmentId === null}
          onClick={() => void refreshNow()}
          className="grid size-5 shrink-0 place-items-center rounded-full text-muted hover:bg-hover hover:text-fg disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-50"
        >
          <RefreshCw className={`size-3 ${refreshing ? "animate-spin" : ""}`} aria-hidden />
        </button>
      </Tooltip>
    </footer>
  );
}
