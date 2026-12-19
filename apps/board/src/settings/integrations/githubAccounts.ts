import {
  type HostCredentialSettings,
  readHostCredentialSettings,
} from "@t3tools/client-runtime/source-control-clients";
import type {
  ServerSettings,
  SourceControlProviderAuth,
  SourceControlProviderDiscoveryItem,
} from "@t3tools/contracts";

export const GITHUB_HOST_KEY = "github";

export type GithubAccountEntry = NonNullable<SourceControlProviderAuth["accounts"]>[number];

export interface GithubHostGroup {
  readonly host: string;
  readonly activeAccount: string | null;
  readonly selectable: ReadonlyArray<string>;
  readonly defaultAccount: string | null;
  readonly repositories: Readonly<Record<string, string>>;
  readonly environmentVariable: string | null;
}

const hasEntries = (
  record: Readonly<Record<string, string>> | undefined,
): record is Readonly<Record<string, string>> =>
  record !== undefined && Object.keys(record).length > 0;

export function normalizeRepoKey(value: string): string | null {
  const trimmed = value.trim().toLowerCase();
  return /^[^/\s]+\/[^/\s]+$/.test(trimmed) ? trimmed : null;
}

export function readGithubHostGroups(
  settings: Pick<ServerSettings, "sourceControlHosts">,
  discovery: Pick<SourceControlProviderDiscoveryItem, "auth"> | undefined,
): ReadonlyArray<GithubHostGroup> {
  const current = readHostCredentialSettings(settings, GITHUB_HOST_KEY);
  const accounts = discovery?.auth.accounts ?? [];
  const hostSet = new Set<string>(accounts.map((entry) => entry.host));
  for (const [host, choice] of Object.entries(current.hosts)) {
    if (choice.account !== undefined || hasEntries(choice.repositories)) hostSet.add(host);
  }
  return [...hostSet].map((host) => {
    const entries = accounts.filter((entry) => entry.host === host);
    const selectable = entries
      .filter((entry) => entry.environmentVariable === undefined && entry.authenticated)
      .map((entry) => entry.account);
    const active =
      entries.find(
        (entry) => entry.environmentVariable === undefined && entry.authenticated && entry.active,
      )?.account ??
      selectable[0] ??
      null;
    const saved = current.hosts[host];
    return {
      host,
      activeAccount: active,
      selectable,
      defaultAccount: saved?.account ?? null,
      repositories: saved?.repositories ?? {},
      environmentVariable:
        entries.find((entry) => entry.environmentVariable !== undefined)?.environmentVariable ??
        null,
    };
  });
}

function patchGithubHosts(
  settings: Pick<ServerSettings, "sourceControlHosts">,
  host: string,
  nextChoice: {
    readonly account?: string | undefined;
    readonly repositories?: Readonly<Record<string, string>> | undefined;
  },
): { readonly sourceControlHosts: ServerSettings["sourceControlHosts"] } {
  const current: HostCredentialSettings = readHostCredentialSettings(settings, GITHUB_HOST_KEY);
  const previous = current.hosts[host];
  const enabled = previous?.enabled ?? true;
  const account = nextChoice.account;
  const owners = previous?.owners;
  const repositories = nextChoice.repositories;
  const { [host]: _removed, ...restHosts } = current.hosts;
  const updatedHosts =
    enabled && account === undefined && !hasEntries(owners) && !hasEntries(repositories)
      ? restHosts
      : {
          ...restHosts,
          [host]: {
            enabled,
            ...(account === undefined ? {} : { account }),
            ...(hasEntries(owners) ? { owners } : {}),
            ...(hasEntries(repositories) ? { repositories } : {}),
          },
        };
  return {
    sourceControlHosts: {
      ...settings.sourceControlHosts,
      [GITHUB_HOST_KEY]: {
        ...current,
        hosts: updatedHosts,
      },
    },
  };
}

export function setGithubDefaultAccount(
  settings: Pick<ServerSettings, "sourceControlHosts">,
  host: string,
  account: string | null,
) {
  const current = readHostCredentialSettings(settings, GITHUB_HOST_KEY);
  const previous = current.hosts[host];
  return patchGithubHosts(settings, host, {
    account: account ?? undefined,
    repositories: previous?.repositories,
  });
}

export function setGithubRepoAccount(
  settings: Pick<ServerSettings, "sourceControlHosts">,
  host: string,
  repository: string,
  account: string | null,
): { readonly sourceControlHosts: ServerSettings["sourceControlHosts"] } | null {
  const key = normalizeRepoKey(repository);
  if (key === null) return null;
  const current = readHostCredentialSettings(settings, GITHUB_HOST_KEY);
  const previous = current.hosts[host];
  const { [key]: _removed, ...restRepos } = previous?.repositories ?? {};
  const nextRepos = account === null ? restRepos : { ...restRepos, [key]: account };
  return patchGithubHosts(settings, host, {
    account: previous?.account,
    repositories: nextRepos,
  });
}
