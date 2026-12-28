import type { PreviewSessionSnapshot } from "@t3tools/contracts/preview";

export interface AgentTabRef {
  readonly threadId: string;
  readonly tabId: string;
}

export interface BoardPreviewThread {
  readonly threadId: string;
  readonly title: string;
}

export interface BoardBrowserTab {
  readonly threadId: string;
  readonly threadTitle: string;
  readonly tabId: string;
  readonly pageTitle: string;
  readonly url: string;
}

export function collectBoardPreviewThreads(input: {
  readonly orchestratorThreadId: string | null;
  readonly family: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly freeAgents: ReadonlyArray<{ readonly threadId: string }>;
  readonly snapshotThreads: ReadonlyArray<{ readonly id: string; readonly title: string }>;
}): ReadonlyArray<BoardPreviewThread> {
  const seen = new Set<string>();
  const threads: Array<BoardPreviewThread> = [];
  const add = (threadId: string, title: string) => {
    if (seen.has(threadId)) return;
    seen.add(threadId);
    threads.push({ threadId, title });
  };
  if (input.orchestratorThreadId !== null && input.orchestratorThreadId !== "") {
    add(input.orchestratorThreadId, "Orchestrator");
  }
  for (const row of input.family) {
    add(row.id, row.title);
  }
  const titles = new Map(input.snapshotThreads.map((thread) => [thread.id, thread.title]));
  for (const free of input.freeAgents) {
    add(free.threadId, titles.get(free.threadId) ?? "Free agent");
  }
  return threads;
}

export function boardBrowserTabFromSession(
  threadTitle: string,
  session: PreviewSessionSnapshot,
): BoardBrowserTab {
  const { navStatus } = session;
  const pageTitle = "title" in navStatus ? navStatus.title : "";
  const url = "url" in navStatus ? navStatus.url : "";
  return {
    threadId: session.threadId,
    threadTitle,
    tabId: session.tabId,
    pageTitle: pageTitle || url || "Blank tab",
    url,
  };
}
