import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";

import { assertion, message, outcome } from "./phone-push-smoke.mjs";

NodeTest.test(
  "the assertion is an RS256 JWT for FCM that the account's public key verifies",
  () => {
    const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });
    const account = {
      client_email: "board@example.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
    };
    const [header, claims, signature] = assertion(account, 1_700_000_000).split(".");
    const decode = (part) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    NodeAssert.deepEqual(decode(header), { alg: "RS256", typ: "JWT" });
    NodeAssert.deepEqual(decode(claims), {
      iss: "board@example.iam.gserviceaccount.com",
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: 1_700_000_000,
      exp: 1_700_003_600,
    });
    const verified = NodeCrypto.createVerify("RSA-SHA256")
      .update(`${header}.${claims}`)
      .verify(publicKey, signature, "base64url");
    NodeAssert.equal(verified, true);
  },
);

NodeTest.test("the message carries the route and project on the board-alerts channel", () => {
  NodeAssert.deepEqual(message("tok", "foryou/t3-board/q-1", "/home/me/repo"), {
    message: {
      token: "tok",
      notification: { title: "Agent Board test", body: "Notifications reach this phone." },
      data: { route: "foryou/t3-board/q-1", project: "/home/me/repo" },
      android: { priority: "HIGH", notification: { channel_id: "board-alerts" } },
    },
  });
  NodeAssert.deepEqual(message("tok", undefined, "/home/me/repo").message.data, {});
});

NodeTest.test("FCM's answer reads as sent, unregistered or failed", () => {
  const unregistered = {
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
  NodeAssert.equal(outcome(200, null), "sent");
  NodeAssert.equal(outcome(404, unregistered), "unregistered");
  NodeAssert.equal(
    outcome(403, { error: { status: "PERMISSION_DENIED" } }),
    "failed (403 PERMISSION_DENIED)",
  );
});
