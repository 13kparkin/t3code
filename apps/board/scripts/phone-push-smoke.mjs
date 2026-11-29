#!/usr/bin/env node
// Sends one test notification to every phone in <project dir>/.agentboard/phones.json through the desktop's
// FCM sender, and never prints the key or a push token. Pass the project dir exactly as the engine's
// workspace root, which the phone keys boards by. A route such as foryou/<board folder>/<item id> opens it.
// Usage: node apps/board/scripts/phone-push-smoke.mjs <service-account.json> <project dir> [route]
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { createPhonePush } from "../electron/phonePush.ts";

const [keyPath, project, route] = process.argv.slice(2);
if (!keyPath || !project) {
  console.error(
    "Usage: node apps/board/scripts/phone-push-smoke.mjs <service-account.json> <project dir> [route]",
  );
  process.exit(1);
}
const phonesPath = NodePath.join(project, ".agentboard", "phones.json");
let phones = [];
try {
  phones = NodeFS.existsSync(phonesPath) ? JSON.parse(NodeFS.readFileSync(phonesPath, "utf8")) : [];
} catch {
  // JSON.parse's message quotes the start of the file, which holds push tokens.
  console.error(`${phonesPath} could not be read as JSON.`);
  process.exit(1);
}
if (!Array.isArray(phones) || phones.length === 0) {
  console.error("No phone is registered. Turn notifications on in the phone's Settings tab.");
  process.exit(1);
}
const sender = createPhonePush({
  keyPath: { read: () => keyPath, write: () => undefined },
  readFile: (path) => NodeFS.readFileSync(path, "utf8"),
  fetch: globalThis.fetch,
  now: Date.now,
});
const result = await sender.send(
  {
    title: "Agent Board test",
    body: "Notifications reach this phone.",
    data: route ? { route, project } : null,
  },
  phones.map((phone) => phone.token),
);
if (!result.ok) {
  console.error(result.reason);
  process.exit(1);
}
phones.forEach((phone, index) =>
  console.log(`${phone.name} (${phone.deviceId}): ${result.outcomes[index]}`),
);
process.exit(result.outcomes.every((outcome) => outcome === "sent") ? 0 : 1);
