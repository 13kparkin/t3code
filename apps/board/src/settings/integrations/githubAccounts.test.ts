import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import {
  normalizeRepoKey,
  readGithubHostGroups,
  setGithubDefaultAccount,
  setGithubRepoAccount,
} from "./githubAccounts";

const baseSettings = { sourceControlHosts: {} };

const discovery = {
  auth: {
    status: "authenticated" as const,
    account: Option.some("alice"),
    host: Option.some("github.com"),
    detail: Option.none(),
    accounts: [
      { host: "github.com", account: "alice", active: true, authenticated: true },
      { host: "github.com", account: "alice-work", active: false, authenticated: true },
      { host: "github.com", account: "broken", active: false, authenticated: false },
    ],
  },
};

describe("githubAccounts", () => {
  it("groups authenticated GitHub logins by host and excludes broken logins", () => {
    const groups = readGithubHostGroups(baseSettings, discovery);
    expect(groups).toEqual([
      {
        host: "github.com",
        activeAccount: "alice",
        selectable: ["alice", "alice-work"],
        defaultAccount: null,
        repositories: {},
        environmentVariable: null,
      },
    ]);
  });

  it("saves and clears per-host default and per-repo overrides", () => {
    const withDefault = setGithubDefaultAccount(baseSettings, "github.com", "alice-work");
    const withRepo = setGithubRepoAccount(withDefault, "github.com", "Acme/App", "alice");
    expect(withRepo).not.toBeNull();
    const groups = readGithubHostGroups(withRepo!, discovery);
    expect(groups[0]?.defaultAccount).toBe("alice-work");
    expect(groups[0]?.repositories).toEqual({ "acme/app": "alice" });

    const clearedRepo = setGithubRepoAccount(withRepo!, "github.com", "acme/app", null);
    expect(readGithubHostGroups(clearedRepo!, discovery)[0]?.repositories).toEqual({});

    const clearedDefault = setGithubDefaultAccount(clearedRepo!, "github.com", null);
    expect(readGithubHostGroups(clearedDefault, discovery)[0]?.defaultAccount).toBeNull();
  });

  it("validates owner/repo names before adding overrides", () => {
    expect(normalizeRepoKey("  OctoCat/Hello-World ")).toBe("octocat/hello-world");
    expect(normalizeRepoKey("invalid")).toBeNull();
    expect(setGithubRepoAccount(baseSettings, "github.com", "not-a-repo", "alice")).toBeNull();
  });
});
