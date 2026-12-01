import * as Schema from "effect/Schema";

export const TicketSkill = Schema.Struct({
  name: Schema.String.check(Schema.isNonEmpty()),
  projectSkill: Schema.Boolean,
});
export type TicketSkill = typeof TicketSkill.Type;

/** The machine skill a board writes ticket details with when Settings names none. */
export const DEFAULT_TICKET_SKILL = "create-ticket";
