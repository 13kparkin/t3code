// No electron import: scripts/phone-push-smoke.mjs runs this file under plain Node.
import * as NodeCrypto from "node:crypto";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type {
  PhoneKeyState,
  PhoneOutcome,
  PhonePush,
  PhoneSendResult,
} from "../src/connection/engineState";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
// firebase-admin refreshes 5 minutes before expiry, so a send never carries a token that lapses in flight.
const REFRESH_EARLY_MS = 5 * 60_000;
// Phones are sent one after another, so one stalled connection must not hold up the rest or Send test.
const FETCH_TIMEOUT_MS = 10_000;

const Account = Schema.Struct({
  project_id: Schema.String,
  client_email: Schema.String,
  private_key: Schema.String,
});
type Account = typeof Account.Type;
const decodeAccount = Schema.decodeUnknownOption(Schema.fromJsonString(Account));
const decodeToken = Schema.decodeUnknownOption(
  Schema.Struct({ access_token: Schema.String, expires_in: Schema.Number }),
);
const FcmError = Schema.Struct({
  status: Schema.optionalKey(Schema.String),
  details: Schema.optionalKey(
    Schema.Array(Schema.Struct({ errorCode: Schema.optionalKey(Schema.String) })),
  ),
});
type FcmError = typeof FcmError.Type;
const decodeFcmError = Schema.decodeUnknownOption(Schema.Struct({ error: FcmError }));

type ParsedKey =
  | { readonly ok: true; readonly account: Account }
  | { readonly ok: false; readonly problem: string };

/** A problem never quotes the file, which holds a private key. */
function parseAccount(text: string): ParsedKey {
  const account = Option.getOrUndefined(decodeAccount(text));
  if (account === undefined) {
    return { ok: false, problem: "This file is not a Firebase service-account key." };
  }
  try {
    NodeCrypto.createPrivateKey(account.private_key);
    return { ok: true, account };
  } catch {
    return { ok: false, problem: "The key file's private_key is not a valid private key." };
  }
}

/** The signed JWT that Google trades for an access token, per its service-account OAuth guide. */
export function assertion(account: Account, issuedAt: number): string {
  const part = (value: Readonly<Record<string, string | number>>) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: TOKEN_URL,
    iat: issuedAt,
    exp: issuedAt + 3600,
  })}`;
  const signature = NodeCrypto.createSign("RSA-SHA256")
    .update(unsigned)
    .sign(account.private_key, "base64url");
  return `${unsigned}.${signature}`;
}

// Data-only, because FCM keeps only the newest notification message for an offline phone and up to 100 data messages.
// expo-notifications shows it from data.title and data.message on data.channelId when the app is not in front.
const message = (token: string, push: PhonePush) => ({
  message: {
    token,
    data: { title: push.title, message: push.body, channelId: "board-alerts", ...push.data },
    android: { priority: "HIGH" },
  },
});

/** FCM's code is in its FcmError detail, else the status. Only a dead token is unregistered; INVALID_ARGUMENT can be the payload. */
function outcome(status: number, error: FcmError | undefined): PhoneOutcome {
  if (status >= 200 && status < 300) return "sent";
  const code = error?.details?.find((detail) => detail.errorCode)?.errorCode ?? error?.status;
  return code === "UNREGISTERED" || code === "NOT_FOUND"
    ? "unregistered"
    : `failed (${status}${code === undefined ? "" : ` ${code}`})`;
}

/** `readFile` reads the key here, so the private key never leaves this process. */
export function createPhonePush(options: {
  readonly keyPath: { readonly read: () => string; readonly write: (path: string) => void };
  readonly readFile: (path: string) => string;
  readonly fetch: typeof globalThis.fetch;
  readonly now: () => number;
}) {
  let cached: { readonly path: string; readonly token: string; readonly expiresAt: number } | null =
    null;

  const load = (): { readonly path: string; readonly parsed: ParsedKey } | null => {
    const path = options.keyPath.read().trim();
    if (path === "") return null;
    try {
      return { path, parsed: parseAccount(options.readFile(path)) };
    } catch {
      return { path, parsed: { ok: false, problem: "The key file could not be read." } };
    }
  };

  const key = (): PhoneKeyState => {
    const loaded = load();
    return loaded === null
      ? { path: null, problem: null }
      : { path: loaded.path, problem: loaded.parsed.ok ? null : loaded.parsed.problem };
  };

  const bearer = async (path: string, account: Account): Promise<string> => {
    if (cached?.path === path && options.now() < cached.expiresAt - REFRESH_EARLY_MS) {
      return cached.token;
    }
    const response = await options.fetch(TOKEN_URL, {
      method: "POST",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: assertion(account, Math.floor(options.now() / 1000)),
      }),
    });
    const token = response.ok
      ? Option.getOrUndefined(decodeToken(await response.json().catch(() => null)))
      : undefined;
    if (token === undefined) {
      throw new Error(`Google refused the service-account key (HTTP ${response.status}).`);
    }
    cached = {
      path,
      token: token.access_token,
      expiresAt: options.now() + token.expires_in * 1000,
    };
    return token.access_token;
  };

  const send = async (push: PhonePush, tokens: ReadonlyArray<string>): Promise<PhoneSendResult> => {
    const loaded = load();
    if (loaded === null) {
      return { ok: false, reason: "No service-account key. Choose one in Settings, Phone." };
    }
    if (!loaded.parsed.ok) return { ok: false, reason: loaded.parsed.problem };
    const { account } = loaded.parsed;
    let authorization: string;
    try {
      authorization = `Bearer ${await bearer(loaded.path, account)}`;
    } catch (cause) {
      return { ok: false, reason: cause instanceof Error ? cause.message : String(cause) };
    }
    const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`;
    const outcomes: PhoneOutcome[] = [];
    for (const token of tokens) {
      try {
        const response = await options.fetch(url, {
          method: "POST",
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          headers: { authorization, "content-type": "application/json" },
          body: JSON.stringify(message(token, push)),
        });
        const body = response.ok ? null : await response.json().catch(() => null);
        outcomes.push(outcome(response.status, Option.getOrUndefined(decodeFcmError(body))?.error));
      } catch {
        outcomes.push("failed (network)");
      }
    }
    return { ok: true, outcomes };
  };

  return {
    key,
    setKeyPath: (path: string): PhoneKeyState => {
      options.keyPath.write(path);
      cached = null;
      return key();
    },
    send,
  };
}
