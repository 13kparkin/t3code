import type { ServerProvider } from "@t3tools/contracts/server";

import { type Board, effectiveAutoRouting } from "../domain/board";
import { parseStandingRules, pickRoleTarget, type RoutingDecision } from "../domain/routing";
import {
  type CatalogEntry,
  CURATED_MODEL_CATALOG,
  type LivePricingSnapshot,
  resolveCatalogFreshness,
  type TicketComplexity,
} from "../domain/routingCatalog";
import type { Ticket } from "../domain/ticket";
import {
  registryText,
  type Role,
  type RoleContext,
  resolveRoles,
} from "../orchestrator/boardRoles";
import { rolesForBoard } from "../orchestrator/roleSpecs";
import { buildCandidateInstances } from "./paceLine";
import {
  formatAutoRegistry,
  type RoleTierDecisions,
  type TicketOverrideRow,
} from "./registryFormat";

export interface RoutingBoardInput {
  readonly board: Pick<
    Board,
    | "roleTargets"
    | "roleDefaults"
    | "preferCloud"
    | "supervisors"
    | "autoRouting"
    | "autoRoutingDefault"
  >;
  readonly roles: ReadonlyArray<Role>;
  readonly context: RoleContext;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly tickets: ReadonlyArray<Ticket>;
  readonly preferencesMd: string | null;
  readonly livePricing: LivePricingSnapshot | null;
}

export interface RoutingBoardResult {
  readonly autoRouting: boolean;
  readonly registryMarkdown: string;
  readonly usedInstanceIds: ReadonlySet<string>;
}

export class RoutingService {
  private readonly catalog: ReadonlyArray<CatalogEntry>;

  constructor(catalog: ReadonlyArray<CatalogEntry> = CURATED_MODEL_CATALOG) {
    this.catalog = catalog;
  }

  resolveBoard(input: RoutingBoardInput): RoutingBoardResult {
    const supervisors = input.board.supervisors === true;
    const activeRoles = rolesForBoard(input.roles, supervisors);
    const autoOn = effectiveAutoRouting(input.board);
    if (!autoOn) {
      const resolved = resolveRoles(
        activeRoles,
        { board: input.board.roleTargets, allBoards: input.board.roleDefaults },
        input.context,
      );
      const usedInstanceIds = new Set<string>();
      for (const role of resolved) {
        if (role.target.providerInstanceId !== undefined) {
          usedInstanceIds.add(role.target.providerInstanceId);
        }
      }
      return {
        autoRouting: false,
        registryMarkdown: registryText(resolved, input.board.preferCloud ?? false, supervisors),
        usedInstanceIds,
      };
    }

    const candidates = buildCandidateInstances(
      input.context.instances,
      input.providers,
      input.context.drivers,
      input.context.nowMs,
    );
    const parsedRules = parseStandingRules(input.preferencesMd);
    const catalogSlugs = new Set(this.catalog.map((entry) => entry.slug));
    const unlistedSet = new Set<string>();
    for (const instance of input.context.instances) {
      for (const slug of instance.offered) {
        if (!catalogSlugs.has(slug)) unlistedSet.add(slug);
      }
    }

    const usedInstanceIds = new Set<string>();
    const roleDecisions: RoleTierDecisions[] = activeRoles.map((role) => {
      const resolveComplexity = (complexity: TicketComplexity): RoutingDecision => {
        const decision = pickRoleTarget({
          role,
          complexity,
          ticketKey: null,
          ticketOverride: undefined,
          standingRules: parsedRules.rules,
          boardPin: input.board.roleTargets?.[role.name],
          allBoardsPin: input.board.roleDefaults?.[role.name],
          autoRouting: true,
          boardInstanceId: input.context.boardInstanceId,
          instances: candidates,
          drivers: input.context.drivers,
          catalog: this.catalog,
          livePricing: input.livePricing,
          nowMs: input.context.nowMs,
        });
        if (decision.target.providerInstanceId !== undefined) {
          usedInstanceIds.add(decision.target.providerInstanceId);
        }
        return decision;
      };
      return {
        role,
        byComplexity: {
          simple: resolveComplexity("simple"),
          standard: resolveComplexity("standard"),
          hard: resolveComplexity("hard"),
        },
      };
    });

    const activeTickets = input.tickets.filter(
      (ticket) => ticket.stage !== "merged" && ticket.stage !== "off_path",
    );
    const knownRoles = new Set(activeRoles.map((role) => role.name));
    const ticketOverrides: TicketOverrideRow[] = [];
    const seenTicketRoles = new Set<string>();
    const addTicketOverrideRow = (
      ticket: Ticket,
      roleName: string,
      ticketOverride: Ticket["routingOverride"],
    ) => {
      if (roleName !== "*" && !knownRoles.has(roleName)) return;
      const key = `${ticket.key}:${roleName}`;
      if (seenTicketRoles.has(key)) return;
      seenTicketRoles.add(key);
      const role =
        roleName === "*" ? activeRoles[0] : activeRoles.find((entry) => entry.name === roleName);
      if (role === undefined) return;
      const decision = pickRoleTarget({
        role,
        complexity: ticket.complexity ?? "standard",
        ticketKey: ticket.key,
        ticketOverride,
        standingRules: parsedRules.rules,
        boardPin: input.board.roleTargets?.[roleName],
        allBoardsPin: input.board.roleDefaults?.[roleName],
        autoRouting: true,
        boardInstanceId: input.context.boardInstanceId,
        instances: candidates,
        drivers: input.context.drivers,
        catalog: this.catalog,
        livePricing: input.livePricing,
        nowMs: input.context.nowMs,
      });
      ticketOverrides.push({ ticketKey: ticket.key, roleName, decision });
      if (decision.target.providerInstanceId !== undefined) {
        usedInstanceIds.add(decision.target.providerInstanceId);
      }
    };

    const prefixRules = parsedRules.rules.filter((rule) => rule.match.ticketPrefix !== undefined);
    for (const ticket of activeTickets) {
      const override = ticket.routingOverride;
      const wideOnly: Ticket["routingOverride"] =
        override?.target !== undefined
          ? {
              target: override.target,
              ...(override.reason === undefined ? {} : { reason: override.reason }),
            }
          : undefined;
      if (override !== undefined) {
        if (override.roles !== undefined) {
          for (const roleName of Object.keys(override.roles)) {
            addTicketOverrideRow(ticket, roleName, override);
          }
        }
        if (wideOnly !== undefined) {
          addTicketOverrideRow(ticket, "*", wideOnly);
        }
      }
      const complexity = ticket.complexity ?? "standard";
      for (const rule of prefixRules) {
        const prefix = rule.match.ticketPrefix;
        if (prefix === undefined || !ticket.key.startsWith(prefix)) continue;
        if (
          rule.match.complexity !== undefined &&
          rule.match.complexity.length > 0 &&
          !rule.match.complexity.includes(complexity)
        ) {
          continue;
        }
        const targetRoles =
          rule.match.roles !== undefined && rule.match.roles.length > 0
            ? rule.match.roles.filter((name) => knownRoles.has(name))
            : rule.kind === "pin"
              ? ["*"]
              : activeRoles.map((role) => role.name);
        for (const roleName of targetRoles) {
          addTicketOverrideRow(ticket, roleName, roleName === "*" ? wideOnly : override);
        }
      }
    }

    const freshness = resolveCatalogFreshness(this.catalog, input.livePricing, input.context.nowMs);

    return {
      autoRouting: true,
      registryMarkdown: formatAutoRegistry({
        roleDecisions,
        ticketOverrides,
        ruleProblems: parsedRules.problems,
        unlistedModels: [...unlistedSet].toSorted(),
        catalog: this.catalog,
        freshness,
        preferCloud: input.board.preferCloud ?? false,
        supervisors,
        nowMs: input.context.nowMs,
      }),
      usedInstanceIds,
    };
  }
}
