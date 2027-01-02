import { LAB_REPO } from "../domain/board";
import { type ReviewTemplate, templateFacts } from "../domain/reviewTemplate";
import { type OversizeFile, oversizeNotices } from "../domain/storeRead";
import { SUPERVISOR_RULES_PATH } from "../domain/supervisorAssets";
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
  readonly supervisors?: boolean;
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
  const base = FACTS.replaceAll("{{boardDir}}", input.boardDir)
    .replaceAll("{{builderCap}}", String(input.builderCap))
    .replaceAll("{{cloudBuilderCap}}", String(input.cloudBuilderCap))
    .replaceAll("{{preferCloud}}", input.preferCloud ? "on" : "off")
    .replaceAll("{{project}}", input.project)
    .replaceAll("{{projectDir}}", input.projectDir)
    .replaceAll("{{reviewTemplate}}", templateFacts(input.reviewTemplate))
    .replaceAll("{{usage}}", usageFacts(input.usage));
  if (input.supervisors !== true) return base;
  return `${base.trimEnd()}\n- Supervisors are on. Read \`${input.boardDir}/${SUPERVISOR_RULES_PATH}\` before you start work.\n`;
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
  readonly builderCap: number;
  /** The newest line of `decisions.tsv`: its time and its decision. */
  readonly latestDecision: { readonly time: string; readonly decision: string } | null;
  /** Unreadable `tickets.json` and `additions.json` items, and oversize store files. A bad `foryou.jsonl` line shows in the board's banner. */
  readonly problems: ReadonlyArray<string>;
}

/** What the orchestrator card shows from `decisions.tsv`, builder cap, and store errors. */
export function orchestratorStats(
  files: Pick<StoreFiles, "decisions" | "oversize"> & Partial<StoreFiles>,
  builderCap: number,
): OrchestratorStats {
  const decisionRows = (files.decisions ?? "")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => line.split("\t"));
  const [time, decision] = decisionRows.length > 1 ? (decisionRows.at(-1) ?? []) : [];

  return {
    builderCap,
    latestDecision: time === undefined || decision === undefined ? null : { time, decision },
    problems: oversizeNotices(files).map((file) => file.notice),
  };
}
