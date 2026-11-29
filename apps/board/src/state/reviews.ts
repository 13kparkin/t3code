import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom, type AtomRegistry } from "effect/reactivity";
import * as Option from "effect/Option";

import { isArchivedBoard } from "../domain/board";
import {
  pickTemplate,
  type ReviewTemplate,
  templateFacts,
  withTemplate,
} from "../domain/reviewTemplate";
import { messageOrchestrator } from "../foryou/actions";
import { retargetReviewTemplate, updateBoard, type ValidBoard } from "../store/boardFiles";
import { readingsFor, type UsageReading, usageCrossings } from "../usage/usageNotice";
import { boardEngine, localState, projectBoardsAtom } from "./boards";
import { engineEnvironmentIdAtom, environmentProjects } from "./projects";
import { engineProvidersAtom } from "./server";

/** The templates the user built on the Reviews page. The saved list replaces the empty one on launch. */
export const reviewTemplatesAtom = Atom.writable(
  (get): ReadonlyArray<ReviewTemplate> => {
    void localState.read().then((state) => get.setSelf(state.reviewTemplates));
    return [];
  },
  (context, next: ReadonlyArray<ReviewTemplate>) => context.setSelf(next),
).pipe(Atom.keepAlive, Atom.withLabel("review-templates"));

export function saveReviewTemplates(
  registry: AtomRegistry.AtomRegistry,
  templates: ReadonlyArray<ReviewTemplate>,
) {
  registry.set(reviewTemplatesAtom, templates);
  return localState.update((state) => ({ ...state, reviewTemplates: templates }));
}

/**
 * Saves the board's template pick in `board.json`, where no name means the system template, and
 * tells a running orchestrator. Resolves to the failure text, or null once saved and sent.
 */
export async function setBoardReviewTemplate(
  registry: AtomRegistry.AtomRegistry,
  project: Pick<EnvironmentProject, "id" | "environmentId" | "workspaceRoot">,
  listed: ValidBoard,
  name: string | undefined,
): Promise<string | null> {
  let board;
  try {
    board = await updateBoard(
      boardEngine(registry, project.environmentId).files,
      project.workspaceRoot,
      listed.folder,
      { reviewTemplate: name },
    );
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  } finally {
    registry.refresh(projectBoardsAtom(project.id));
  }
  if (board.orchestratorThreadId === null) return null;
  const template = pickTemplate(name, (await localState.read()).reviewTemplates);
  return announceTemplate(registry, project.environmentId, board.orchestratorThreadId, template);
}

function announceTemplate(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  orchestratorThreadId: string,
  template: ReviewTemplate,
) {
  return messageOrchestrator(
    registry,
    environmentId,
    orchestratorThreadId,
    async () =>
      `Review template changed to \`${template.name}\`. It applies from the next ticket.\n${templateFacts(template)}`,
  );
}

/**
 * Saves `next` in place of the custom template named `editing`, moves every board in every project
 * that picked the old name, and tells the orchestrator of each one not archived. Resolves to the
 * failure text, one line per failed board, or null once all are saved and sent.
 */
export async function editReviewTemplate(
  registry: AtomRegistry.AtomRegistry,
  editing: string,
  next: ReviewTemplate,
): Promise<string | null> {
  try {
    await saveReviewTemplates(
      registry,
      withTemplate(registry.get(reviewTemplatesAtom), editing, next),
    );
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  }
  const failures: string[] = [];
  for (const project of registry.get(environmentProjects.projectsAtom)) {
    try {
      const boards = await retargetReviewTemplate(
        boardEngine(registry, project.environmentId).files,
        project.workspaceRoot,
        editing,
        next.name,
      );
      // Archived boards keep their pick, so a restore keeps it, but their stopped orchestrators get no turn.
      for (const listed of boards) {
        const { board } = listed;
        if (board.orchestratorThreadId === null || isArchivedBoard(project, listed)) continue;
        const failure = await announceTemplate(
          registry,
          project.environmentId,
          board.orchestratorThreadId,
          next,
        );
        if (failure !== null) failures.push(`${project.title} / ${board.name}: ${failure}`);
      }
    } catch (failure) {
      failures.push(
        `${project.title}: ${failure instanceof Error ? failure.message : String(failure)}`,
      );
    } finally {
      registry.refresh(projectBoardsAtom(project.id));
    }
  }
  if (failures.length === 0) return null;
  return [...failures, "To resend to one board, pick its template again on that board."].join("\n");
}

/**
 * The usage windows of one orchestrator's provider, by `<instance id>/<thread id>`. While a card
 * shows it, each window that passes 50, 80, or 95 percent sends the orchestrator one message.
 */
export const usageNoticeAtom = Atom.family((key: string) =>
  Atom.make<ReadonlyArray<UsageReading>>((get) => {
    const split = key.indexOf("/");
    const environmentId = get(engineEnvironmentIdAtom);
    const readings = readingsFor(get(engineProvidersAtom), key.slice(0, split), Date.now());
    const before = Option.getOrNull(get.self<ReadonlyArray<UsageReading>>());
    if (before !== null && environmentId !== null) {
      for (const message of usageCrossings(before, readings)) {
        void messageOrchestrator(
          get.registry,
          environmentId,
          key.slice(split + 1),
          async () => message,
        );
      }
    }
    return readings;
  }).pipe(Atom.withLabel(`usage-notice:${key}`)),
);
