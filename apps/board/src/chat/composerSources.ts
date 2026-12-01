import { projectEnvironment } from "../state/projects";
import { pullRequestEnvironment } from "../state/prStatus";
import { serverEnvironment } from "../state/server";
import { createTriggerLookup } from "./triggerLookup";
import { createWorkspaceSnapshot } from "./workspaceSnapshot";

export const useTriggerLookup = createTriggerLookup({
  searchEntries: projectEnvironment.searchEntries,
  pullRequests: pullRequestEnvironment,
});

export const useWorkspaceSnapshot = createWorkspaceSnapshot({
  providers: serverEnvironment.providersValueAtom,
  refreshProviders: serverEnvironment.refreshProviders,
});
