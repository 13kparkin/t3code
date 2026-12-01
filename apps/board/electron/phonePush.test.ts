import * as NodeCrypto from "node:crypto";

import { describe, expect, it } from "vite-plus/test";

import { assertion, createPhonePush } from "./phonePush";

const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const ACCOUNT = {
  project_id: "agent-board-phone",
  client_email: "board@agent-board-phone.iam.gserviceaccount.com",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
};
const MERGE = {
  title: "Merge ready, T-106-3",
  body: "T3 board",
  data: { route: "foryou/t3-board/m1", project: "/home/me/repo" },
};
const UNREGISTERED = {
  error: {
    status: "NOT_FOUND",
    details: [
      {
        "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError",
        errorCode: "UNREGISTERED",
      },
    ],
  },
};

interface Call {
  readonly url: string;
  readonly authorization: string | null;
  readonly body: string;
}

function setup(
  options: { keyText?: string; fcm?: Record<string, { status: number; body: unknown }> } = {},
) {
  const calls: Call[] = [];
  let clock = 1_700_000_000_000;
  let issued = 0;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = String(init?.body);
    calls.push({ url, authorization: new Headers(init?.headers).get("authorization"), body });
    if (url === "https://oauth2.googleapis.com/token") {
      issued += 1;
      return Response.json({ access_token: `access-${issued}`, expires_in: 3600 });
    }
    const token = JSON.parse(body).message.token;
    const answer = options.fcm?.[token] ?? { status: 200, body: { name: "projects/x/messages/1" } };
    return Response.json(answer.body, { status: answer.status });
  };
  let path = "/keys/account.json";
  const push = createPhonePush({
    keyPath: { read: () => path, write: (next) => void (path = next) },
    readFile: () => options.keyText ?? JSON.stringify(ACCOUNT),
    fetch,
    now: () => clock,
  });
  return { push, calls, advance: (ms: number) => void (clock += ms) };
}

describe("createPhonePush", () => {
  it("posts one data-only HTTP v1 message per phone, with no notification block or collapse key", async () => {
    const { push, calls } = setup();
    expect(await push.send(MERGE, ["tok-a", "tok-b"])).toEqual({
      ok: true,
      outcomes: ["sent", "sent"],
    });
    const fcm = calls.filter((call) => call.url.includes("fcm.googleapis.com"));
    expect(fcm.map((call) => call.url)).toEqual([
      "https://fcm.googleapis.com/v1/projects/agent-board-phone/messages:send",
      "https://fcm.googleapis.com/v1/projects/agent-board-phone/messages:send",
    ]);
    expect(fcm[0]?.authorization).toBe("Bearer access-1");
    expect(JSON.parse(fcm[0]?.body ?? "")).toEqual({
      message: {
        token: "tok-a",
        data: {
          title: "Merge ready, T-106-3",
          message: "T3 board",
          channelId: "board-alerts",
          route: "foryou/t3-board/m1",
          project: "/home/me/repo",
        },
        android: { priority: "HIGH" },
      },
    });
  });

  it("sends Send test, which has no route, as a data-only message too", async () => {
    const { push, calls } = setup();
    await push.send(
      { title: "Agent Board test", body: "Notifications reach this phone.", data: null },
      ["tok-a"],
    );
    expect(JSON.parse(calls.find((call) => call.url.includes("fcm"))?.body ?? "").message).toEqual({
      token: "tok-a",
      data: {
        title: "Agent Board test",
        message: "Notifications reach this phone.",
        channelId: "board-alerts",
      },
      android: { priority: "HIGH" },
    });
  });

  it("reuses the access token within its lifetime and mints a new one before it expires", async () => {
    const { push, calls, advance } = setup();
    await push.send(MERGE, ["tok-a"]);
    advance(50 * 60_000);
    await push.send(MERGE, ["tok-a"]);
    advance(6 * 60_000);
    await push.send(MERGE, ["tok-a"]);
    expect(
      calls.filter((call) => call.url.includes("fcm")).map((call) => call.authorization),
    ).toEqual(["Bearer access-1", "Bearer access-1", "Bearer access-2"]);
  });

  it("reads UNREGISTERED as a dead token and INVALID_ARGUMENT as a failure", async () => {
    const { push } = setup({
      fcm: {
        gone: { status: 404, body: UNREGISTERED },
        odd: { status: 400, body: { error: { status: "INVALID_ARGUMENT" } } },
      },
    });
    expect(await push.send(MERGE, ["gone", "odd", "tok-a"])).toEqual({
      ok: true,
      outcomes: ["unregistered", "failed (400 INVALID_ARGUMENT)", "sent"],
    });
  });

  it("reports a bad key file without sending or quoting it", async () => {
    const { push, calls } = setup({ keyText: '{"private_key": "secret-looking"}' });
    expect(push.key()).toEqual({
      path: "/keys/account.json",
      problem: "This file is not a Firebase service-account key.",
    });
    expect(await push.send(MERGE, ["tok-a"])).toEqual({
      ok: false,
      reason: "This file is not a Firebase service-account key.",
    });
    expect(calls).toEqual([]);
  });
});

it("signs an RS256 JWT for FCM that the account's public key verifies", () => {
  const [header = "", claims = "", signature = ""] = assertion(ACCOUNT, 1_700_000_000).split(".");
  const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  expect(decode(header)).toEqual({ alg: "RS256", typ: "JWT" });
  expect(decode(claims)).toEqual({
    iss: ACCOUNT.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: 1_700_000_000,
    exp: 1_700_003_600,
  });
  const verified = NodeCrypto.createVerify("RSA-SHA256")
    .update(`${header}.${claims}`)
    .verify(publicKey, signature, "base64url");
  expect(verified).toBe(true);
});
