import type { ServerSettings } from "@t3tools/contracts/settings";
import type { SourceControlProviderDiscoveryItem } from "@t3tools/contracts/sourceControl";
import { type FormEvent, useState } from "react";

import { buttonClass } from "../controls/buttonClass";
import {
  readGithubHostGroups,
  setGithubDefaultAccount,
  setGithubRepoAccount,
} from "./githubAccounts";

const ACTIVE_CLI = "";

/** Per-host and per-repository GitHub account selection backed by `sourceControlHosts.github`. */
export function GithubAccountsCard({
  settings,
  github,
  onSave,
}: {
  settings: ServerSettings;
  github: SourceControlProviderDiscoveryItem | undefined;
  onSave: (patch: { readonly sourceControlHosts: ServerSettings["sourceControlHosts"] }) => void;
}) {
  const groups = readGithubHostGroups(settings, github);
  const [repoInput, setRepoInput] = useState("");
  const [accountInput, setAccountInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (groups.length === 0) return null;

  const addRule = (event: FormEvent, host: string, selectable: ReadonlyArray<string>) => {
    event.preventDefault();
    const chosen = accountInput || selectable[0] || "";
    if (chosen === "") return;
    const patch = setGithubRepoAccount(settings, host, repoInput, chosen);
    if (patch === null) {
      setError("Enter a repository as owner/repo.");
      return;
    }
    setError(null);
    setRepoInput("");
    onSave(patch);
  };

  return (
    <div className="divide-y divide-line border-t border-line">
      {groups.map((group) => (
        <div key={group.host} className="flex flex-col gap-3 px-4 py-3 text-xs">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-medium text-fg">GitHub accounts ({group.host})</p>
              <p className="text-faint">
                {group.environmentVariable !== null
                  ? `Using ${group.environmentVariable} from the environment.`
                  : "Pick the default login or override specific repositories."}
              </p>
            </div>
            {group.selectable.length > 0 && (
              <select
                aria-label={`Default GitHub account for ${group.host}`}
                value={group.defaultAccount ?? ACTIVE_CLI}
                onChange={(event) => {
                  const value = event.target.value;
                  onSave(
                    setGithubDefaultAccount(
                      settings,
                      group.host,
                      value === ACTIVE_CLI ? null : value,
                    ),
                  );
                }}
                className="rounded-md border border-line bg-bg px-2 py-1 text-xs text-fg outline-none focus:border-focus"
              >
                <option value={ACTIVE_CLI}>
                  Active CLI{group.activeAccount !== null ? ` (${group.activeAccount})` : ""}
                </option>
                {group.selectable.map((account) => (
                  <option key={account} value={account}>
                    {account}
                  </option>
                ))}
              </select>
            )}
          </div>
          {Object.entries(group.repositories).map(([repo, account]) => (
            <div key={repo} className="flex items-center justify-between gap-2 pl-2">
              <span className="truncate font-mono text-muted">{repo}</span>
              <div className="flex items-center gap-2">
                <span className="text-fg">{account}</span>
                <button
                  type="button"
                  onClick={() => {
                    const patch = setGithubRepoAccount(settings, group.host, repo, null);
                    if (patch !== null) onSave(patch);
                  }}
                  className={buttonClass}
                >
                  Clear
                </button>
              </div>
            </div>
          ))}
          {group.selectable.length > 0 && (
            <form
              onSubmit={(event) => addRule(event, group.host, group.selectable)}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={repoInput}
                onChange={(event) => {
                  setRepoInput(event.target.value);
                  setError(null);
                }}
                placeholder="owner/repo"
                aria-label="Repository override"
                className="min-w-0 flex-1 rounded-md border border-line bg-bg px-2 py-1 text-xs text-fg outline-none placeholder:text-faint focus:border-focus"
              />
              <select
                aria-label="Account for repository"
                value={accountInput || group.selectable[0] || ""}
                onChange={(event) => setAccountInput(event.target.value)}
                className="rounded-md border border-line bg-bg px-2 py-1 text-xs text-fg outline-none focus:border-focus"
              >
                {group.selectable.map((account) => (
                  <option key={account} value={account}>
                    {account}
                  </option>
                ))}
              </select>
              <button type="submit" className={buttonClass}>
                Add
              </button>
            </form>
          )}
          {error !== null && (
            <p role="alert" className="text-red-400">
              {error}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
