import * as Schema from "effect/Schema";

export const TicketSkill = Schema.Struct({
  name: Schema.String.check(Schema.isNonEmpty()),
  projectSkill: Schema.Boolean,
});
export type TicketSkill = typeof TicketSkill.Type;

/** The machine skill a board writes ticket details with when Settings names none. */
export const DEFAULT_TICKET_SKILL = "create-ticket";

/** The ticket skill as the board facts and the change message state it. */
export function ticketSkillFacts(skill: TicketSkill | null): string {
  const name = `\`${skill?.name ?? DEFAULT_TICKET_SKILL}\`${skill?.projectSkill ? " (project skill)" : ""}`;
  return `- The ticket skill is ${name}. Write every new ticket's details with it.`;
}
