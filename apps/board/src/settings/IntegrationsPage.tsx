import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { AsyncResult } from "effect/reactivity";
import { useContext } from "react";

import { issueTrackerEnvironment } from "../issues/issueAtoms";
import { engineProvidersAtom } from "../state/server";
import { sourceControlEnvironment } from "../state/sourceControl";
import { useUsageClock } from "../usage/useUsageClock";
import { buttonClass } from "./controls/buttonClass";
import { AgentProviderCard } from "./integrations/AgentProviderCard";
import { DevicesSection } from "./integrations/DevicesSection";
import { GithubAccountsCard } from "./integrations/GithubAccountsCard";
import { IntegrationGroup } from "./integrations/IntegrationGroup";
import { JiraCard } from "./integrations/JiraCard";
import { LinearCard } from "./integrations/LinearCard";
import { ProviderCard } from "./integrations/ProviderCard";
import { useSettingsWrite } from "./useSettingsWrite";

export function IntegrationsPage({
  environmentId,
  settings,
}: {
  environmentId: EnvironmentId;
  settings: ServerSettings;
}) {
  const registry = useContext(RegistryContext);
  const providers = useAtomValue(engineProvidersAtom);
  const now = useUsageClock();
  const { status, save } = useSettingsWrite();
  const trackersAtom = issueTrackerEnvironment.connections({ environmentId, input: {} });
  const discoveryAtom = sourceControlEnvironment.discovery({ environmentId, input: {} });
  const trackers = useAtomValue(trackersAtom);
  const discovery = useAtomValue(discoveryAtom);
  const list = AsyncResult.getOrElse(trackers, () => null);
  const hosts = AsyncResult.getOrElse(discovery, () => null)?.sourceControlProviders ?? [];
  const linear = list?.trackers.find((tracker) => tracker.tracker === "linear");
  const issueHosts = hosts.filter((host) => host.kind === "github");
  const problem = (message: string, retry: () => void) => (
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <p role="alert" className="min-w-0 text-xs break-words text-red-400">
        {message}
      </p>
      <button type="button" onClick={retry} className={buttonClass}>
        Retry
      </button>
    </div>
  );

  return (
    <div className="flex flex-col gap-8">
      <IntegrationGroup
        title="Agent providers"
        description="Every agent CLI the engine can run. A provider that is on can run orchestrators and agents, and shows its usage in the bar at the bottom."
      >
        {providers.length === 0 && (
          <p className="px-4 py-3 text-xs text-faint">Asking the engine for its providers.</p>
        )}
        {providers.map((provider) => (
          <AgentProviderCard
            key={provider.instanceId}
            environmentId={environmentId}
            provider={provider}
            settings={settings}
            now={now}
            onSave={(input) => void save(input)}
          />
        ))}
        {status.kind === "failed" && (
          <p role="alert" className="px-4 py-3 text-xs break-words text-red-400">
            {status.message}
          </p>
        )}
      </IntegrationGroup>
      <IntegrationGroup
        title="Source control"
        description="Connect the hosts the board can use for pull requests, checks and review status."
      >
        {hosts.length === 0 &&
          (discovery._tag === "Failure" ? (
            problem("The engine could not report its source control hosts.", () =>
              registry.refresh(discoveryAtom),
            )
          ) : (
            <p className="px-4 py-3 text-xs text-faint">Asking the engine for its hosts.</p>
          ))}
        {hosts.map((item) => (
          <ProviderCard key={item.kind} item={item} purpose="source-control" />
        ))}
        <GithubAccountsCard
          settings={settings}
          github={issueHosts[0]}
          onSave={(patch) => void save({ patch })}
        />
      </IntegrationGroup>
      <IntegrationGroup
        title="Task trackers"
        description="Connect the trackers the board can use to browse issues."
      >
        {linear !== undefined && list !== null && (
          <LinearCard
            environmentId={environmentId}
            tracker={linear}
            bindings={list.bindings}
            checking={trackers.waiting && !linear.connected}
            onRecheck={() => registry.refresh(trackersAtom)}
          />
        )}
        {linear === undefined &&
          (trackers._tag === "Failure" ? (
            problem("The engine could not report its issue trackers.", () =>
              registry.refresh(trackersAtom),
            )
          ) : list === null ? (
            <p className="px-4 py-3 text-xs text-faint">Asking the engine for its trackers.</p>
          ) : null)}
        {issueHosts.map((item) => (
          <ProviderCard key={item.kind} item={item} purpose="tracker" />
        ))}
        <JiraCard />
      </IntegrationGroup>
      <DevicesSection environmentId={environmentId} settings={settings} />
    </div>
  );
}
