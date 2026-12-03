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

/** The service-account key file the main process sends with. Settings shows the problem; the key never leaves main. */
export interface PhoneKeyState {
  readonly path: string | null;
  readonly problem: string | null;
}

/** FCM's answer for one token. `unregistered` means the phone no longer holds it. */
export type PhoneOutcome = "sent" | "unregistered" | `failed (${string})`;

/** One outcome per token, in order, or why nothing was sent. */
export type PhoneSendResult =
  | { readonly ok: true; readonly outcomes: ReadonlyArray<PhoneOutcome> }
  | { readonly ok: false; readonly reason: string };

export const keyCanSend = (key: PhoneKeyState) => key.path !== null && key.problem === null;

export const phonesGetNothing = (phones: ReadonlyArray<PhoneRow>, key: PhoneKeyState) =>
  phones.length > 0 && !keyCanSend(key);

/** One send for the desktop's log, by phone name. A reason can quote what was sent, so tokens are cut. */
export function sendLogLine(
  title: string,
  phones: ReadonlyArray<PhoneRow>,
  result: PhoneSendResult | Error,
): string {
  const names = phones.map((phone) => phone.name).join(", ");
  const text =
    result instanceof Error
      ? `error${names && ` for ${names}`}: ${result.message}`
      : result.ok
        ? phones.map((phone, index) => `${phone.name} ${result.outcomes[index]}`).join(", ")
        : `not sent to ${names}: ${result.reason}`;
  return phones
    .reduce((line, phone) => line.replaceAll(phone.token, "[token]"), `${title}: ${text}`)
    .replace(/\s+/g, " ");
}
