import { useAtomValue } from "@effect/atom-react";
import { getProviderSkillsForSlashMenu } from "@t3tools/client-runtime/providerSkills";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom, type AtomRegistry } from "effect/reactivity";
import * as Option from "effect/Option";
import { useMemo } from "react";

import { isArchivedBoard } from "../domain/board";
import {
  pickTemplate,
  type ReviewTemplate,
  skillRows,
  templateChecks,
  templateFacts,
  withTemplate,
} from "../domain/reviewTemplate";
import { DEFAULT_TICKET_SKILL, type TicketSkill } from "../domain/ticketSkill";
import { messageOrchestrator } from "../foryou/actions";
import {
  listBoards,
  projectSkillNames,
  retargetReviewTemplate,
  updateBoard,
  type ValidBoard,
} from "../store/boardFiles";
import { readingsFor, type UsageReading, usageCrossings } from "../usage/usageNotice";
import { localState, localStateField } from "../store/localState";
import { boardEngine, projectBoardsAtom } from "./boards";
import { engineEnvironmentIdAtom, environmentProjects } from "./projects";
import { engineProvidersAtom, serverEnvironment } from "./server";

const reviewTemplates = localStateField("reviewTemplates");
/** The templates the user built on the Reviews page. The saved list replaces the empty one on launch. */
export const reviewTemplatesAtom = reviewTemplates.atom;

/** The quality checks of the template a board picked by `name`. */
export function useTemplateChecks(name: string | undefined) {
  const custom = useAtomValue(reviewTemplatesAtom);
  return useMemo(() => templateChecks(pickTemplate(name, custom)), [name, custom]);
}

const ticketSkill = localStateField("ticketSkill");
/** The skill every board writes new ticket details with, picked on the Reviews page; null for the default. */
export const ticketSkillAtom = ticketSkill.atom;

const NO_SKILLS: ReadonlyArray<string> = [];

/** The project's own skill names. The listing runs again each time the editor opens. */
const projectSkillsAtom = Atom.family((cwd: string) =>
  Atom.make((get): ReadonlyArray<string> => {
    const environmentId = get(engineEnvironmentIdAtom);
    if (environmentId !== null) {
      // A failed listing leaves this project's skills out until the editor opens again.
      projectSkillNames(boardEngine(get.registry, environmentId).files, cwd).then(
        (names) => get.setSelf(names),
        () => undefined,
      );
    }
    return Option.getOrElse(get.self<ReadonlyArray<string>>(), () => NO_SKILLS);
  }).pipe(Atom.withLabel(`project-skills:${cwd}`)),
);

/** The skills a template can use: the machine's Claude skills, and each open project's own. */
export const templateSkillsAtom = Atom.make((get) => {
  // Board instances count: they load the board's plugin skills, such as pstack-t3's.
  const providers = get(serverEnvironment.configValueAtom(get(engineEnvironmentIdAtom)))?.providers;
  const machine = getProviderSkillsForSlashMenu(
    (providers ?? [])
      .filter((provider) => provider.driver === "claudeAgent")
      .flatMap((provider) => provider.skills),
    true,
  ).map((skill) => skill.name);
  const projects = get(environmentProjects.projectsAtom)
    .filter((project) => project.archivedAt == null)
    .map((project) => ({
      title: project.title,
      names: get(projectSkillsAtom(project.workspaceRoot)),
    }));
  return skillRows(machine, projects);
}).pipe(Atom.withLabel("template-skills"));

export const saveReviewTemplates = (
  registry: AtomRegistry.AtomRegistry,
  templates: ReadonlyArray<ReviewTemplate>,
) => reviewTemplates.change(registry, () => templates);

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
 * Saves the ticket skill, where null means the default, writes it into every board's `board.json`,
 * and tells the orchestrator of each running board not archived. Resolves to the failure text, one
 * line per failed project or board, or null once all are saved and sent.
 */
export async function setTicketSkill(
  registry: AtomRegistry.AtomRegistry,
  next: TicketSkill | null,
): Promise<string | null> {
  try {
    await ticketSkill.change(registry, () => next);
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  }
  const failures: string[] = [];
  for (const project of registry.get(environmentProjects.projectsAtom)) {
    const files = boardEngine(registry, project.environmentId).files;
    try {
      for (const listed of await listBoards(files, project.workspaceRoot, false)) {
        if (!listed.ok) continue;
        const board = await updateBoard(files, project.workspaceRoot, listed.folder, {
          ticketSkill: registry.get(ticketSkillAtom) ?? undefined,
        });
        if (board.orchestratorThreadId === null || isArchivedBoard(project, listed)) continue;
        const failure = await messageOrchestrator(
          registry,
          project.environmentId,
          board.orchestratorThreadId,
          // Reads the pick at send time, so a quicker second pick is the one every board hears.
          async () => {
            const current = registry.get(ticketSkillAtom);
            if (current === null) return `Ticket skill: ${DEFAULT_TICKET_SKILL} (default)`;
            return `Ticket skill: ${current.name}${current.projectSkill ? " (project skill)" : ""}`;
          },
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
  return [...failures, "To write and send it again, pick the ticket skill again."].join("\n");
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
