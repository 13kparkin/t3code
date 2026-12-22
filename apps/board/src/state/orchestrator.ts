import {
  CommandId,
  type EnvironmentId,
  ORCHESTRATION_V2_WS_METHODS,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { Atom, type AtomRegistry } from "effect/reactivity";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import { engineBridge } from "../connection/bridge";
import { connectionAtomRuntime } from "../connection/runtime";
import { BOARDS_DIR } from "../domain/board";
import { CLOUD_RUNS_FILE } from "../domain/cloudRun";
import { pickTemplate } from "../domain/reviewTemplate";
import { sameOversize, settleStoreFile } from "../domain/storeRead";
import { parseTickets } from "../domain/ticket";
import { renderRules, type StoreFiles } from "../orchestrator/brief";
import {
  launchOrchestrator,
  type LaunchPorts,
  type OrchestratorSelection,
  type OrchestratorTarget,
} from "../orchestrator/launch";
import {
  planAgentsInstance,
  planOrchestratorInstance,
  readPstack,
  standingInstructions,
} from "../orchestrator/orchestratorInstance";
import { defaultSetupPatch } from "../settings/settingsModel";
import type { ValidBoard } from "../store/boardFiles";
import { readingsFor } from "../usage/usageNotice";
import { localState } from "../store/localState";
import { boardEngine, boardProjectAtom, newId, projectBoardsAtom } from "./boards";
import { runMergeCleanup } from "../worktrees/mergeCleanupAtoms";
import { runRoleTargetRequests, writeBoardRegistry } from "./roleTargets";
import { runSettingChangeRequests } from "./routing";
import { engineConnectionAtom } from "./projects";
import { engineProvidersAtom, engineSettingsAtom, serverEnvironment } from "./server";

export const launchThread = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "board:thread:launch",
  tag: ORCHESTRATION_V2_WS_METHODS.launchThread,
});
const threadProjection = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "board:thread:projection",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
});

type BoardProject = Pick<
  EnvironmentProject,
  "id" | "environmentId" | "workspaceRoot" | "title" | "scripts"
>;

// The adapter above is written for Claude Code, which loads the checkout as a plugin; other providers do not.
const pluginlessNote = (dir: string) =>
  `This provider does not load pstack-t3 as a plugin, and CLAUDE_CODE_PLUGIN_DIRS is not set. The checkout is \`${dir}\`: every skill is \`${dir}/skills/<name>/SKILL.md\` and the role files are in \`${dir}/agents/\`. Read a skill from there wherever the rules above say to load it. Name that folder as the pstack-t3 folder in every agent's task, and tell the agent to name it in the task of any agent it starts. Your provider's own subagent tool is not turned off, so start agents only with \`delegate_task\`.`;

/**
 * For Claude Code: the orchestrator instance for the picked instance, with the standing instructions
 * in its launch arguments, and the instance its children run on. Both load the pstack-t3 checkout.
 * The engine's settings are written only for an instance that is missing or differs. Other drivers
 * take no such arguments, so they run on the picked instance with the rules in the first message.
 */
export async function ensureOrchestratorInstance(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  selection: OrchestratorSelection,
): Promise<OrchestratorTarget> {
  const pstack = await engineBridge.ensurePstack();
  if (!pstack.ok) throw new Error(`pstack not loaded: ${pstack.reason}`);
  const { files, run } = boardEngine(registry, environmentId);
  // The full path goes as the relative path because only that field expands `~/` on the engine.
  const text = await readPstack((path) => files.read(pstack.dir, path), pstack.dir);
  if (selection.driver !== "claudeAgent") {
    return {
      instanceId: selection.instanceId,
      standing: `${standingInstructions(text, renderRules())}\n\n${pluginlessNote(pstack.dir)}`,
    };
  }
  const settings = registry.get(engineSettingsAtom);
  if (settings === null) throw new Error("The engine's settings have not loaded yet.");
  const base = { instanceId: selection.instanceId, driver: selection.driver };
  const agents = planAgentsInstance({
    providerInstances: settings.providerInstances,
    base,
    pluginDir: pstack.dir,
  });
  const orchestrator = planOrchestratorInstance({
    providerInstances: settings.providerInstances,
    base,
    pstack: text,
    rules: renderRules(),
    pluginDir: pstack.dir,
  });
  for (const { mutation } of [agents, orchestrator]) {
    if (mutation === null) continue;
    await run(
      runAtomCommand(
        registry,
        serverEnvironment.updateSettings,
        { environmentId, input: { patch: {}, providerInstanceMutation: mutation } },
        { reportFailure: false },
      ),
    );
  }
  return { instanceId: orchestrator.instanceId, standing: null };
}

/** Starts the board's orchestrator on the chosen instance and model, and saves its thread in `board.json`. */
export async function startBoardOrchestrator(
  registry: AtomRegistry.AtomRegistry,
  project: BoardProject,
  listed: ValidBoard,
  selection: OrchestratorSelection,
): Promise<ValidBoard> {
  const { environmentId } = project;
  const { files, threads, run } = boardEngine(registry, environmentId);
  const settings = registry.get(engineSettingsAtom);
  const setup = settings === null ? null : defaultSetupPatch(settings, project);
  if (setup !== null) {
    await run(
      runAtomCommand(
        registry,
        serverEnvironment.updateSettings,
        { environmentId, input: setup },
        { reportFailure: false },
      ),
    );
  }
  const ports: LaunchPorts = {
    files,
    orchestratorInstance: (picked) => ensureOrchestratorInstance(registry, environmentId, picked),
    launchThread: async (request) =>
      (
        await run(
          runAtomCommand(
            registry,
            launchThread,
            {
              environmentId,
              input: {
                commandId: CommandId.make(newId()),
                projectId: project.id,
                title: request.title,
                modelSelection: {
                  instanceId: ProviderInstanceId.make(request.instanceId),
                  model: request.model,
                  ...(request.options.length > 0 ? { options: request.options } : {}),
                },
                runtimeMode: request.runtimeMode,
                interactionMode: "default",
                workspaceStrategy: { type: "root" },
                initialMessage: { text: request.firstMessage, attachments: [] },
              },
            },
            { reportFailure: false },
          ),
        )
      ).threadId,
    projection: async (threadId) => {
      const thread = await run(
        runAtomCommand(
          registry,
          threadProjection,
          { environmentId, input: { threadId: ThreadId.make(threadId) } },
          { reportFailure: false },
        ),
      );
      return {
        runs: thread.runs,
        messages: thread.messages,
        failures: thread.turnItems.flatMap((item) => (item.type === "error" ? [item.failure] : [])),
      };
    },
    discard: threads.archive,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
  try {
    await writeBoardRegistry(registry, project, listed.folder, selection.instanceId);
    const saved = await localState.read();
    const board = await launchOrchestrator(
      ports,
      {
        cwd: project.workspaceRoot,
        folder: listed.folder,
        board: listed.board,
        project: project.title,
        reviewTemplate: pickTemplate(listed.board.reviewTemplate, saved.reviewTemplates),
        ticketSkill: saved.ticketSkill,
        usage: readingsFor(registry.get(engineProvidersAtom), selection.instanceId, Date.now()),
      },
      selection,
    );
    return { ...listed, board };
  } finally {
    registry.refresh(projectBoardsAtom(project.id));
  }
}

const stagesOf = (text: string | null): ReadonlyMap<string, string> => {
  const parsed = text === null ? null : parseTickets(text);
  return new Map(
    parsed !== null && Result.isSuccess(parsed)
      ? parsed.success.map((ticket) => [ticket.key, ticket.stage])
      : [],
  );
};

const REVIEWED = new Set(["verifying", "pr", "awaiting_approval", "merged"]);

/** Marks a ticket entering `reviewing` and one leaving it for a stage that follows a clean verdict. */
function markReviews(before: string | null, after: string | null) {
  const earlier = stagesOf(before);
  for (const [key, stage] of stagesOf(after)) {
    const was = earlier.get(key);
    if (stage === "reviewing" && was !== "reviewing") {
      performance.mark("board:review-start", { detail: { key } });
    } else if (was === "reviewing" && REVIEWED.has(stage)) {
      performance.mark("board:review-clean", { detail: { key } });
    }
  }
}

const STORE_POLL_MS = 3_000;

const sameFiles = (left: StoreFiles | null, right: StoreFiles) =>
  left !== null &&
  left.tickets === right.tickets &&
  left.forYou === right.forYou &&
  left.decisions === right.decisions &&
  left.additions === right.additions &&
  left.details === right.details &&
  left.docs === right.docs &&
  left.cloudRuns === right.cloudRuns &&
  left.preferences === right.preferences &&
  sameOversize(left.oversize, right.oversize);

/**
 * The orchestrator's store files for one board, by `<projectId>/<folder>`. The orchestrator writes
 * them with its own tools, so the app reads them again every few seconds while a card shows them.
 */
export const boardStoreAtom = Atom.family((key: string) =>
  Atom.make<StoreFiles | null>((get) => {
    const split = key.indexOf("/");
    const projectId = key.slice(0, split);
    const folder = key.slice(split + 1);
    const project = get(boardProjectAtom(projectId));
    if (get(engineConnectionAtom).state.phase === "connected" && project !== undefined) {
      const { files } = boardEngine(get.registry, project.environmentId);
      const read = (name: string) =>
        files.read(project.workspaceRoot, `${BOARDS_DIR}/${folder}/${name}`);
      const refresh = () =>
        Promise.allSettled([
          read("tickets.json"),
          read("foryou.jsonl"),
          read("decisions.tsv"),
          read("additions.json"),
          read("ticket-details.json"),
          read("docs.json"),
          read(CLOUD_RUNS_FILE),
          read("preferences.md"),
        ]).then(
          ([tickets, forYou, decisions, additions, details, docs, cloudRuns, preferences]) => {
            const last = Option.getOrNull(get.self<StoreFiles | null>()) ?? null;
            const settle = (
              name: string,
              result: PromiseSettledResult<string | null>,
              before: string | null | undefined,
            ) => settleStoreFile(name, result, before, last?.oversize);
            const reads = {
              tickets: settle("tickets.json", tickets, last?.tickets),
              forYou: settle("foryou.jsonl", forYou, last?.forYou),
              decisions: settle("decisions.tsv", decisions, last?.decisions),
              additions: settle("additions.json", additions, last?.additions),
              details: settle("ticket-details.json", details, last?.details),
              docs: settle("docs.json", docs, last?.docs),
              cloudRuns: settle(CLOUD_RUNS_FILE, cloudRuns, last?.cloudRuns),
              preferences: settle("preferences.md", preferences, last?.preferences),
            };
            const settled = Object.values(reads);
            if (settled.every((file) => file.unreadable)) return;
            const next = {
              tickets: reads.tickets.text,
              forYou: reads.forYou.text,
              decisions: reads.decisions.text,
              additions: reads.additions.text,
              details: reads.details.text,
              docs: reads.docs.text,
              cloudRuns: reads.cloudRuns.text,
              preferences: reads.preferences.text,
              oversize: settled.flatMap((file) => (file.oversize === null ? [] : [file.oversize])),
            };
            const freshForYou = reads.forYou.fresh ? next.forYou : null;
            // Every read, not only on a change, so an item that waited on the provider list resolves once it loads.
            if (freshForYou?.includes('"role_target"')) {
              runRoleTargetRequests(get.registry, project, key, folder, freshForYou);
            }
            if (freshForYou?.includes('"setting_change"')) {
              runSettingChangeRequests(get.registry, project, key, folder, freshForYou);
            }
            if (
              last !== null &&
              (last.tickets !== next.tickets || last.preferences !== next.preferences)
            ) {
              const boards = get.registry.get(projectBoardsAtom(project.id));
              const listed =
                boards.status === "ready"
                  ? boards.boards.find((entry) => entry.ok && entry.folder === folder)
                  : undefined;
              if (listed?.ok && (listed.board.autoRouting ?? listed.board.autoRoutingDefault)) {
                void writeBoardRegistry(get.registry, project, folder).catch(() => undefined);
              }
            }
            if (!sameFiles(last, next)) {
              if (last !== null && last.tickets !== next.tickets) {
                markReviews(last.tickets, next.tickets);
              }
              if (reads.tickets.fresh && last?.tickets !== next.tickets) {
                runMergeCleanup(get.registry, project, key, folder, next.tickets);
              }
              if (last !== null && last.forYou !== next.forYou) {
                performance.mark("board:foryou-file-change", { detail: { key } });
              }
              get.setSelf(next);
            }
          },
        );
      void refresh();
      const timer = setInterval(() => void refresh(), STORE_POLL_MS);
      get.addFinalizer(() => clearInterval(timer));
    }
    return Option.getOrElse(get.self<StoreFiles | null>(), () => null);
  }).pipe(Atom.withLabel(`board-store:${key}`)),
);
