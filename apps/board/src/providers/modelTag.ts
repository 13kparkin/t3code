import { resolveModelShortName } from "@t3tools/client-runtime/provider-clients";
import { isProviderDriverKind, type ServerProvider } from "@t3tools/contracts";
import { formatModelSlugName, resolveSelectableModel } from "@t3tools/shared/model";

import { agentsBaseId, baseInstanceId } from "../domain/orchestratorInstanceId";

export interface AgentModelTag {
  readonly short: string;
  readonly full: string;
  readonly slug: string;
}

export type ModelTagProvider = Pick<ServerProvider, "driver" | "models">;

export function canonicalInstanceId(instanceId: string): string {
  return baseInstanceId(agentsBaseId(instanceId));
}

/** Matches base, `board-orchestrator-*`, and `board-agents-*` instance IDs against engine providers. */
export function createDriverLookup(
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver">>,
): (instanceId: string) => string | null {
  const drivers = new Map<string, string>(
    providers.map((provider) => [provider.instanceId, provider.driver]),
  );
  return (instanceId) => drivers.get(canonicalInstanceId(instanceId)) ?? null;
}

function stripSubProviderPrefix(label: string, subProvider: string | undefined): string {
  const qualifier = subProvider?.trim();
  if (!qualifier) return label;
  const escaped = qualifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return label.replace(new RegExp(`^${escaped}(?:\\s*[.:/-]\\s*|\\s+)`, "iu"), "").trim() || label;
}

function findCatalogModel(
  providers: ReadonlyArray<ModelTagProvider>,
  slug: string,
): {
  readonly provider: ModelTagProvider;
  readonly model: ServerProvider["models"][number];
} | null {
  for (const provider of providers) {
    const resolved = resolveSelectableModel(provider.driver, slug, provider.models);
    if (resolved === null) continue;
    const model = provider.models.find((candidate) => candidate.slug === resolved);
    if (model !== undefined) return { provider, model };
  }
  return null;
}

export function resolveAgentModelTag(input: {
  readonly model: string | null | undefined;
  readonly driver?: string | null | undefined;
  readonly providers?: ReadonlyArray<ModelTagProvider> | undefined;
}): AgentModelTag | null {
  const slug = input.model?.trim() ?? "";
  if (slug === "") return null;

  const driverKind = isProviderDriverKind(input.driver) ? input.driver : null;
  const providers = input.providers ?? [];
  const preferred =
    driverKind === null ? [] : providers.filter((provider) => provider.driver === driverKind);
  const rest =
    driverKind === null
      ? providers
      : providers.filter((provider) => provider.driver !== driverKind);
  const match = findCatalogModel(preferred, slug) ?? findCatalogModel(rest, slug);

  if (match !== null) {
    const full = match.model.name;
    const rawShort = resolveModelShortName(match.model, match.provider.driver) ?? full;
    return {
      short: stripSubProviderPrefix(rawShort, match.model.subProvider),
      full,
      slug,
    };
  }

  const full = formatModelSlugName(slug);
  const short = resolveModelShortName({ name: full }, driverKind) ?? full;
  return { short, full, slug };
}
