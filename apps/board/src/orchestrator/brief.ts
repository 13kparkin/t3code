import * as Result from "effect/Result";

import { LAB_REPO } from "../domain/board";
import { mergeForYou, openCards } from "../domain/forYou";
import { type ReviewTemplate, templateFacts } from "../domain/reviewTemplate";
import { type OversizeFile, oversizeNotices } from "../domain/storeRead";
import { parseTickets, type TicketStage } from "../domain/ticket";
import { type UsageReading, usageFacts } from "../usage/usageNotice";
import template from "./brief.md?raw";
import { ROLES, rolesTable } from "./roles";

/** What differs between boards, which the first message carries. */
export interface BoardFacts {
  /** The board folder's absolute path. */
  readonly boardDir: string;
  /** The local builder cap. */
  readonly builderCap: number;
  readonly cloudBuilderCap: number;
  readonly preferCloud: boolean;
  readonly project: string;
  /** The project's absolute path, which is the orchestrator's working folder. */
  readonly projectDir: string;
  readonly reviewTemplate: ReviewTemplate | null;
  /** The orchestrator's provider's usage windows when the board launched. */
  readonly usage: ReadonlyArray<UsageReading>;
}

const FACTS_AT = template.indexOf("# Board facts");
const RULES = template.slice(0, FACTS_AT).trimEnd();
const FACTS = template.slice(FACTS_AT);

/** The rules every board's orchestrator follows, with the roles filled in. They hold nothing about one board. */
export function renderRules(): string {
  return RULES.replaceAll("{{roles}}", rolesTable(ROLES)).replaceAll("{{labRepo}}", LAB_REPO);
}

/** The board's folder, where agents run and both caps, project, review template, and usage. */
export function renderFacts(input: BoardFacts): string {
  return FACTS.replaceAll("{{boardDir}}", input.boardDir)
    .replaceAll("{{builderCap}}", String(input.builderCap))
    .replaceAll("{{cloudBuilderCap}}", String(input.cloudBuilderCap))
    .replaceAll("{{preferCloud}}", input.preferCloud ? "on" : "off")
    .replaceAll("{{project}}", input.project)
    .replaceAll("{{projectDir}}", input.projectDir)
    .replaceAll("{{reviewTemplate}}", templateFacts(input.reviewTemplate))
    .replaceAll("{{usage}}", usageFacts(input.usage));
}

export interface StoreFiles {
  /** The text of each store file, or null when the orchestrator has not written it yet. */
  readonly tickets: string | null;
  readonly forYou: string | null;
  readonly decisions: string | null;
  readonly additions: string | null;
  readonly details: string | null;
  readonly docs: string | null;
  readonly cloudRuns: string | null;
  readonly preferences?: string | null;
  readonly oversize: ReadonlyArray<OversizeFile>;
}

export interface OrchestratorStats {
  readonly stages: Readonly<Record<TicketStage, number>>;
  readonly ticketTotal: number;
  readonly forYouOpen: number;
  readonly builderCap: number;
  /** The newest line of `decisions.tsv`: its time and its decision. */
  readonly latestDecision: { readonly time: string; readonly decision: string } | null;
  /** Unreadable `tickets.json` and `additions.json` items, and oversize store files. A bad `foryou.jsonl` line shows in the board's banner. */
  readonly problems: ReadonlyArray<string>;
}

/**
 * What the orchestrator card shows. A building agent is one ticket in `building`, and an item is
 * open while its latest line says so, because the orchestrator resolves an item by appending a line.
 */
export function orchestratorStats(
  files: Pick<StoreFiles, "tickets" | "forYou" | "decisions" | "oversize"> & Partial<StoreFiles>,
  builderCap: number,
): OrchestratorStats {
  const problems: string[] = [];
  const stages = {
    todo: 0,
    planned: 0,
    building: 0,
    reviewing: 0,
    verifying: 0,
    pr: 0,
    awaiting_approval: 0,
    merged: 0,
    off_path: 0,
  };

  if (files.tickets !== null) {
    const tickets = parseTickets(files.tickets);
    if (Result.isFailure(tickets)) problems.push(tickets.failure.message);
    else for (const ticket of tickets.success) stages[ticket.stage] += 1;
  }

  for (const file of oversizeNotices(files)) problems.push(file.notice);

  const forYou = mergeForYou(files.forYou, []);

  const decisionRows = (files.decisions ?? "")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => line.split("\t"));
  const [time, decision] = decisionRows.length > 1 ? (decisionRows.at(-1) ?? []) : [];

  return {
    stages,
    ticketTotal: Object.values(stages).reduce((sum, count) => sum + count, 0),
    forYouOpen: openCards(forYou.cards).length,
    builderCap,
    latestDecision: time === undefined || decision === undefined ? null : { time, decision },
    problems,
  };
}
