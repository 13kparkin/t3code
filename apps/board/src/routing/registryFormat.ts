import { runsIn } from "../domain/roleRegistry";
import { layerLabel, type RoutingDecision, type StandingRuleProblem } from "../domain/routing";
import {
  type CatalogEntry,
  type CatalogFreshness,
  formatFreshnessTag,
  TICKET_COMPLEXITIES,
  type TicketComplexity,
} from "../domain/routingCatalog";
import type { Role } from "../orchestrator/boardRoles";

export interface RoleTierDecisions {
  readonly role: Role;
  readonly byComplexity: Readonly<Record<TicketComplexity, RoutingDecision>>;
}

export interface TicketOverrideRow {
  readonly ticketKey: string;
  readonly roleName: string;
  readonly decision: RoutingDecision;
}

const sanitizeCell = (text: string) =>
  text
    .replace(/[\r\n\t]+/g, " ")
    .replaceAll("|", "\\|")
    .replaceAll("`", "'")
    .trim();

const formatTarget = (target: RoutingDecision["target"]) => sanitizeCell(JSON.stringify(target));

const useFor = (role: Role) =>
  sanitizeCell(role.description.split(/(?<=\.)\s/)[0] ?? role.description);

export function formatAutoRegistry(params: {
  readonly roleDecisions: ReadonlyArray<RoleTierDecisions>;
  readonly ticketOverrides: ReadonlyArray<TicketOverrideRow>;
  readonly ruleProblems: ReadonlyArray<StandingRuleProblem>;
  readonly unlistedModels: ReadonlyArray<string>;
  readonly catalog: ReadonlyArray<CatalogEntry>;
  readonly freshness: CatalogFreshness;
  readonly preferCloud: boolean;
  readonly supervisors?: boolean;
  readonly nowMs: number;
}): string {
  const {
    roleDecisions,
    ticketOverrides,
    ruleProblems,
    unlistedModels,
    catalog,
    freshness,
    preferCloud,
    supervisors = false,
    nowMs,
  } = params;

  const freshnessBanner = formatFreshnessTag(catalog, freshness, nowMs);

  const primaryRows = roleDecisions.map(({ role, byComplexity }) => {
    const standard = byComplexity.standard;
    const runs = runsIn(preferCloud, { name: role.name, driver: standard.driver });
    return `| \`${sanitizeCell(role.name)}\` | ${useFor(role)} | \`${sanitizeCell(role.t3Role)}\` | \`${sanitizeCell(role.isolation)}\` | \`${formatTarget(standard.target)}\` | ${role.readOnly ? "yes" : "no"} | \`${runs}\` |`;
  });

  const complexityRows = roleDecisions.map(({ role, byComplexity }) => {
    const std = byComplexity.standard;
    const standardRuns = runsIn(preferCloud, { name: role.name, driver: std.driver });
    const cells = TICKET_COMPLEXITIES.map((tier) => {
      const decision = byComplexity[tier];
      const tierRuns = runsIn(preferCloud, { name: role.name, driver: decision.driver });
      const runsSuffix = tierRuns === standardRuns ? "" : ` (runs=${tierRuns})`;
      return decision.status === "blocked"
        ? `BLOCKED \`${formatTarget(decision.target)}\`${runsSuffix}`
        : `\`${formatTarget(decision.target)}\`${runsSuffix}`;
    });
    const layersDiffer =
      layerLabel(byComplexity.simple.layer) !== layerLabel(std.layer) ||
      layerLabel(byComplexity.hard.layer) !== layerLabel(std.layer);
    const layer = sanitizeCell(
      layersDiffer
        ? TICKET_COMPLEXITIES.map(
            (tier) => `${tier}: ${layerLabel(byComplexity[tier].layer)}`,
          ).join("; ")
        : layerLabel(std.layer),
    );
    const reasonsDiffer =
      byComplexity.simple.reason !== std.reason || byComplexity.hard.reason !== std.reason;
    const reasonText = (tier: TicketComplexity) => {
      const d = byComplexity[tier];
      return d.stalenessNote === null ? d.reason : `${d.reason} ${d.stalenessNote}`;
    };
    const reason = sanitizeCell(
      reasonsDiffer || layersDiffer
        ? TICKET_COMPLEXITIES.map((tier) => `${tier}: ${reasonText(tier)}`).join("; ")
        : reasonText("standard"),
    );
    return `| \`${sanitizeCell(role.name)}\` | ${cells[0]} | ${cells[1]} | ${cells[2]} | \`${layer}\` | ${reason} |`;
  });

  const blockedLines: string[] = [];
  for (const { role, byComplexity } of roleDecisions) {
    for (const tier of TICKET_COMPLEXITIES) {
      const decision = byComplexity[tier];
      if (decision.status !== "blocked") continue;
      const fallback =
        decision.suggestedFallback === null
          ? ""
          : ` Suggested fallback: \`${formatTarget(decision.suggestedFallback.target)}\` (${sanitizeCell(decision.suggestedFallback.summary)}).`;
      blockedLines.push(
        `- \`${sanitizeCell(role.name)}\` (${tier}, layer=\`${sanitizeCell(layerLabel(decision.layer))}\`): ${sanitizeCell(decision.reason.replace(/\.?$/, "."))}${fallback}`,
      );
    }
  }
  for (const row of ticketOverrides) {
    if (row.decision.status !== "blocked") continue;
    const fallback =
      row.decision.suggestedFallback === null
        ? ""
        : ` Suggested fallback: \`${formatTarget(row.decision.suggestedFallback.target)}\` (${sanitizeCell(row.decision.suggestedFallback.summary)}).`;
    blockedLines.push(
      `- \`${sanitizeCell(row.ticketKey)}\` / \`${sanitizeCell(row.roleName)}\` (layer=\`${sanitizeCell(layerLabel(row.decision.layer))}\`): ${sanitizeCell(row.decision.reason.replace(/\.?$/, "."))}${fallback}`,
    );
  }

  const sections: string[] = [
    "# Role registry",
    "",
    `Automatic routing: on · ${sanitizeCell(freshnessBanner)}`,
    "",
    "The app writes this file whenever routing inputs change, and replaces any edit. Start a child only as a role below, with `delegate_task`, and only when a skill step you run names one.",
    "- Read this file again right before each call. Check `## Ticket overrides` for `(ticketKey, role)` first; otherwise read the ticket's complexity column in `## Targets by complexity` (default `standard`). Copy `role`, `isolation`, and `target` as written. `title`: `[<ticket key>] <role>`. `task`: start with `Read <this folder>/<role>.md and act as that role.`",
    "- If a row is marked `BLOCKED`, never switch its provider or model silently. Post a `question` item in `foryou.jsonl` naming the ticket, role, deciding layer, and reason (include any suggested fallback as an option).",
    "- A `providerInstanceId` that does not start with `board-agents-` loads no plugin. Name the pstack-t3 folder in that child's task.",
    supervisors
      ? "- `Runs` says where the role runs. The orchestrator and a `supervisor` start a `cloud` row as a cloud run, never with `delegate_task`. Any other agent starts only `local` rows. Only Claude and Antigravity targets run `cloud`; other targets run `local`."
      : "- `Runs` says where the role runs. The orchestrator starts a `cloud` row as a cloud run, never with `delegate_task`. Any other agent starts only `local` rows. Only Claude and Antigravity targets run `cloud`; other targets run `local`.",
    "",
    "| Role | Use for | `role` | `isolation` | `target` | Read-only | Runs |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...primaryRows,
    "",
    "## Targets by complexity",
    "",
    "| Role | `simple` | `standard` | `hard` | Layer | Reason |",
    "| --- | --- | --- | --- | --- | --- |",
    ...complexityRows,
  ];

  if (ticketOverrides.length > 0) {
    sections.push(
      "",
      "## Ticket overrides",
      "",
      "| Ticket | Role | `target` | Runs | Layer | Status / Reason |",
      "| --- | --- | --- | --- | --- | --- |",
      ...ticketOverrides.map((row) => {
        const runs = runsIn(preferCloud, { name: row.roleName, driver: row.decision.driver });
        const status =
          row.decision.status === "blocked"
            ? `BLOCKED: ${sanitizeCell(row.decision.reason)}`
            : sanitizeCell(row.decision.reason);
        return `| \`${sanitizeCell(row.ticketKey)}\` | \`${sanitizeCell(row.roleName)}\` | \`${formatTarget(row.decision.target)}\` | \`${runs}\` | \`${sanitizeCell(layerLabel(row.decision.layer))}\` | ${status} |`;
      }),
    );
  }

  if (blockedLines.length > 0) {
    sections.push("", "## Blocked overrides", "", ...blockedLines);
  }

  if (ruleProblems.length > 0) {
    sections.push(
      "",
      "## Standing rule diagnostics",
      "",
      ...ruleProblems.map((problem) => `- line ${problem.line}: ${sanitizeCell(problem.message)}`),
    );
  }

  if (unlistedModels.length > 0) {
    sections.push("", `Unlisted offered models: ${unlistedModels.map(sanitizeCell).join(", ")}.`);
  }

  sections.push("");
  return sections.join("\n");
}
