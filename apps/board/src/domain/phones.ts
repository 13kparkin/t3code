import { BOARDS_DIR } from "./board";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

/** The push registry: one row per phone, in each board project's gitignored `.agentboard` folder. */
export const PHONES_PATH = `${BOARDS_DIR}/phones.json`;

const PhoneRow = Schema.Struct({
  deviceId: Schema.String,
  token: Schema.String,
  name: Schema.String,
  updatedAt: Schema.String,
});
export type PhoneRow = typeof PhoneRow.Type;

const decodePhones = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Array(PhoneRow)));

/** A file that does not parse holds no row anyone can send to, so the next write replaces it. */
export const readPhones = (text: string | null): ReadonlyArray<PhoneRow> =>
  text === null ? [] : Result.getOrElse(decodePhones(text), () => []);

/** The file with this phone's row put in, or taken out when `row` is null. Null when nothing changes. */
export function nextPhones(
  text: string | null,
  deviceId: string,
  row: PhoneRow | null,
): string | null {
  const rows = readPhones(text);
  const mine = rows.find((phone) => phone.deviceId === deviceId);
  const same =
    row === null ? mine === undefined : mine?.token === row.token && mine.name === row.name;
  if (same) return null;
  const others = rows.filter((phone) => phone.deviceId !== deviceId);
  return `${JSON.stringify(row === null ? others : [...others, row], null, 2)}\n`;
}

/** The file without the rows holding a dead token. A phone that registered a new token keeps its row. Null when nothing changes. */
export function withoutTokens(text: string | null, dead: ReadonlySet<string>): string | null {
  const rows = readPhones(text);
  const kept = rows.filter((phone) => !dead.has(phone.token));
  return kept.length === rows.length ? null : `${JSON.stringify(kept, null, 2)}\n`;
}
