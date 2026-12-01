import { createTriggerLookup } from "@agent-board/app/chat/triggerLookup";
import { createWorkspaceSnapshot } from "@agent-board/app/chat/workspaceSnapshot";
import { createProjectEnvironmentAtoms } from "@t3tools/client-runtime/state/projects";
import { createPullRequestEnvironmentAtoms } from "@t3tools/client-runtime/state/pull-requests";
import { createServerEnvironmentAtoms } from "@t3tools/client-runtime/state/server";
import { createEnvironmentSessionAtoms } from "@t3tools/client-runtime/state/session";

import { environmentProjects } from "../connection/engine";
import { connectionAtomRuntime } from "../connection/runtime";

/** The engine reads behind the composer's menus, built on the phone's connection as desktop builds them on its own. */
export const serverEnvironment = createServerEnvironmentAtoms(connectionAtomRuntime, {
  initialConfigValueAtom:
    createEnvironmentSessionAtoms(connectionAtomRuntime).initialConfigValueAtom,
});

export const useTriggerLookup = createTriggerLookup({
  searchEntries: createProjectEnvironmentAtoms(connectionAtomRuntime, {
    projectAtom: environmentProjects.projectAtom,
  }).searchEntries,
  pullRequests: createPullRequestEnvironmentAtoms(connectionAtomRuntime),
});

export const useWorkspaceSnapshot = createWorkspaceSnapshot({
  providers: serverEnvironment.providersValueAtom,
  refreshProviders: serverEnvironment.refreshProviders,
});
