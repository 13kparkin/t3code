#!/usr/bin/env node
// Sends one test notification to every phone in a project's .agentboard/phones.json, through FCM HTTP v1.
// The service-account JSON is the operator's secret: this reads it and never prints it or a push token.
// Usage: node apps/board/scripts/phone-push-smoke.mjs <service-account.json> <project dir> [route]
// A route such as foryou/<board folder>/<item id> makes a tap open that item in this project.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const base64Url = (value) => Buffer.from(value).toString("base64url");

/** The signed JWT that Google trades for an access token, per its service-account OAuth guide. */
export function assertion(account, issuedAt) {
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64Url(
    JSON.stringify({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: TOKEN_URL,
      iat: issuedAt,
      exp: issuedAt + 3600,
    }),
  );
  const signature = NodeCrypto.createSign("RSA-SHA256")
    .update(`${header}.${claims}`)
    .sign(account.private_key, "base64url");
  return `${header}.${claims}.${signature}`;
}

/** `project` is the workspace root, so the phone can tell two projects' boards with the same folder apart. */
export function message(token, route, project) {
  return {
    message: {
      token,
      notification: { title: "Agent Board test", body: "Notifications reach this phone." },
      data: route ? { route, project } : {},
      android: { priority: "HIGH", notification: { channel_id: "board-alerts" } },
    },
  };
}

/** FCM answers 404 UNREGISTERED for a token the phone no longer holds. */
export const outcome = (status, body) =>
  status >= 200 && status < 300
    ? "sent"
    : body?.error?.details?.some((detail) => detail.errorCode === "UNREGISTERED")
      ? "unregistered"
      : `failed (${status} ${body?.error?.status ?? ""})`.trim();

// JSON.parse's message quotes the start of the file, which holds a private key or push tokens.
function readJson(path, problem) {
  try {
    return JSON.parse(NodeFS.readFileSync(path, "utf8"));
  } catch {
    console.error(problem);
    process.exit(1);
  }
}

async function main() {
  const [accountPath, projectDir, route] = process.argv.slice(2);
  if (!accountPath || !projectDir) {
    console.error(
      "Usage: node apps/board/scripts/phone-push-smoke.mjs <service-account.json> <project dir> [route]",
    );
    process.exit(1);
  }
  const account = readJson(accountPath, "The service-account file could not be read as JSON.");
  const phonesPath = NodePath.join(projectDir, ".agentboard", "phones.json");
  const phones = NodeFS.existsSync(phonesPath)
    ? readJson(phonesPath, `${phonesPath} could not be read as JSON.`)
    : [];
  if (!Array.isArray(phones) || phones.length === 0) {
    console.error("No phone is registered. Turn notifications on in the phone's Settings tab.");
    process.exit(1);
  }
  const auth = await fetch(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: assertion(account, Math.floor(Date.now() / 1000)),
    }),
  });
  if (!auth.ok) {
    console.error(`Google refused the service account (HTTP ${auth.status}).`);
    process.exit(1);
  }
  const { access_token: accessToken } = await auth.json();
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`;
  let failed = false;
  for (const phone of phones) {
    const response = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify(message(phone.token, route, NodePath.resolve(projectDir))),
    });
    const result = outcome(
      response.status,
      response.ok ? null : await response.json().catch(() => null),
    );
    failed ||= result !== "sent";
    console.log(`${phone.name} (${phone.deviceId}): ${result}`);
  }
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href) {
  await main();
}
