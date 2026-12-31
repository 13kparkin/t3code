import { CommandId, type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { Atom, type AtomRegistry } from "effect/reactivity";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import { markPstackReady } from "../chat/skills";
import { engineBridge } from "../connection/bridge";
import { connectionAtomRuntime } from "../connection/runtime";
import { BOARD_FILE, BOARDS_DIR } from "../domain/board";
import { CLOUD_RUNS_FILE } from "../domain/cloudRun";
import { pickTemplate } from "../domain/reviewTemplate";
import { createStoreReader, sameOversize } from "../domain/storeRead";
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
import {
  boardEngine,
  boardProjectAtom,
  engineConnectedAtom,
  lastOpenedBoardAtom,
  newId,
  projectBoardsAtom,
  reloadBoard,
} from "./boards";
import { boardVisibleAtom } from "./boardVisible";
import { runMergeCleanup } from "../worktrees/mergeCleanupAtoms";
import { runRoleTargetRequests, writeBoardRegistry } from "./roleTargets";
import { runSettingChangeRequests } from "./routing";
import { engineProvidersAtom, engineSettingsAtom, serverEnvironment } from "./server";
import { storePollAtom } from "./storePoll";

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
  const { files, run } = boardEngine(registry, environmentId);
  const ensure = async (fresh?: boolean) => {
    const found = await engineBridge.ensurePstack(fresh);
    if (!found.ok) throw new Error(`pstack not loaded: ${found.reason}`);
    markPstackReady(registry, found.commit);
    return found;
  };
  // The full path goes as the relative path because only that field expands `~/` on the engine.
  const readFrom = (dir: string) => readPstack((path) => files.read(dir, path), dir);
  let pstack = await ensure();
  // The answer can name a checkout deleted since this run found it, so a failed read looks once more.
  const text = await readFrom(pstack.dir).catch(async () => {
    pstack = await ensure(true);
    return readFrom(pstack.dir);
  });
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

/** On the open board these are read every round, because an agent edits them in place and can keep the size. */
const EDITED_IN_PLACE = ["tickets", "cloudRuns", "additions", "details"] as const;
/** How often every file is read whatever its size says. */
const FULL_READ_MS = 30_000;
const BACKGROUND_FULL_READ_MS = 120_000;

const STORE_FILE_NAMES = {
  tickets: "tickets.json",
  forYou: "foryou.jsonl",
  decisions: "decisions.tsv",
  additions: "additions.json",
  details: "ticket-details.json",
  docs: "docs.json",
  cloudRuns: CLOUD_RUNS_FILE,
  preferences: "preferences.md",
};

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
 * them with its own tools, so the app checks them every few seconds while a card shows them. A
 * refresh reads all of them now.
 */
export const boardStoreAtom = Atom.family((key: string) =>
  Atom.make<StoreFiles | null>((get) => {
    const split = key.indexOf("/");
    const projectId = key.slice(0, split);
    const folder = key.slice(split + 1);
    const project = get(boardProjectAtom(projectId));
    if (get(engineConnectedAtom) && project !== undefined) {
      const { registry } = get;
      const { files } = boardEngine(registry, project.environmentId);
      const dir = `${BOARDS_DIR}/${folder}`;
      const pathOf = (name: string) => `${project.workspaceRoot}/${dir}/${name}`;
      const names = Object.values(STORE_FILE_NAMES);
      const readStore = createStoreReader(STORE_FILE_NAMES, (name) =>
        files.read(project.workspaceRoot, `${dir}/${name}`),
      );
      const lastFiles = () => Option.getOrNull(get.self<StoreFiles | null>()) ?? null;
      let mounted = true;
      let reading: Promise<void> | null = null;
      let boardSize: number | null | undefined;

      const read = async (sizes: ReadonlyMap<string, number | null> | null) => {
        const nextBoardSize = sizes?.get(pathOf(BOARD_FILE));
        if (nextBoardSize !== undefined) {
          if (boardSize === undefined) boardSize = nextBoardSize;
          else if (boardSize !== nextBoardSize) {
            // A failed reload keeps the old size, so the next round tries again.
            void reloadBoard(registry, project, folder).then(
              () => {
                boardSize = nextBoardSize;
              },
              () => undefined,
            );
          }
        }
        const opened = registry.get(lastOpenedBoardAtom);
        const onScreen =
          opened?.projectId === projectId &&
          opened.folder === folder &&
          registry.get(boardVisibleAtom);
        const settled = await readStore(
          lastFiles(),
          sizes === null
            ? null
            : new Map(names.map((name) => [name, sizes.get(pathOf(name)) ?? null])),
          {
            always: onScreen ? EDITED_IN_PLACE : [],
            fullMs: onScreen ? FULL_READ_MS : BACKGROUND_FULL_READ_MS,
            now: Date.now(),
          },
        );
        if (settled === null || !mounted) return;
        const { files: next, fresh } = settled;
        const last = lastFiles();
        const freshForYou = fresh.has("forYou") ? next.forYou : null;
        // Every round, not only on a change, so an item that waited on the provider list resolves once it loads.
        if (freshForYou?.includes('"role_target"')) {
          runRoleTargetRequests(registry, project, key, folder, freshForYou);
        }
        if (freshForYou?.includes('"setting_change"')) {
          runSettingChangeRequests(registry, project, key, folder, freshForYou);
        }
        if (
          last !== null &&
          (last.tickets !== next.tickets || last.preferences !== next.preferences)
        ) {
          const boards = registry.get(projectBoardsAtom(project.id));
          const listed =
            boards.status === "ready"
              ? boards.boards.find((entry) => entry.ok && entry.folder === folder)
              : undefined;
          if (listed?.ok && (listed.board.autoRouting ?? listed.board.autoRoutingDefault)) {
            void writeBoardRegistry(registry, project, folder).catch(() => undefined);
          }
        }
        if (!sameFiles(last, next)) {
          if (last !== null && last.tickets !== next.tickets) {
            markReviews(last.tickets, next.tickets);
          }
          if (fresh.has("tickets") && last?.tickets !== next.tickets) {
            runMergeCleanup(registry, project, key, folder, next.tickets);
          }
          if (last !== null && last.forYou !== next.forYou) {
            performance.mark("board:foryou-file-change", { detail: { key } });
          }
          get.setSelf(next);
        }
      };
      const round = (sizes: ReadonlyMap<string, number | null> | null) => {
        reading ??= read(sizes)
          .catch(() => undefined)
          .finally(() => {
            reading = null;
          });
        return reading;
      };

      void round(null);
      const leave = get(storePollAtom).add({
        environmentId: project.environmentId,
        paths: [...names, BOARD_FILE].map(pathOf),
        round,
      });
      get.addFinalizer(() => {
        mounted = false;
        leave();
      });
    }
    return Option.getOrElse(get.self<StoreFiles | null>(), () => null);
  }).pipe(Atom.withLabel(`board-store:${key}`)),
);
