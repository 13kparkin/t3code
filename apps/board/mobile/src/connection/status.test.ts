import {
  AVAILABLE_CONNECTION_STATE,
  BearerConnectionCredential,
  ConnectionBlockedError,
  DpopConnectionCredential,
  type SupervisorConnectionPhase,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { isBoundToPhone, pairedEngineStatus } from "./status";

const environmentId = EnvironmentId.make("desk");
const revoked = new ConnectionBlockedError({
  reason: "authentication",
  detail: "Pairing revoked.",
});

describe("pairedEngineStatus", () => {
  it.each<[SupervisorConnectionPhase, ConnectionBlockedError | null, object]>([
    ["available", null, { kind: "connecting" }],
    ["connecting", null, { kind: "connecting" }],
    ["connected", null, { kind: "connected" }],
    ["offline", null, { kind: "reconnecting" }],
    ["backoff", null, { kind: "reconnecting" }],
    ["blocked", revoked, { kind: "refused", detail: "Pairing revoked." }],
  ])("maps %s to its header status", (phase, lastFailure, expected) => {
    expect(
      pairedEngineStatus(environmentId, "Desk PC", {
        ...AVAILABLE_CONNECTION_STATE,
        phase,
        lastFailure,
      }),
    ).toEqual({ environmentId, label: "Desk PC", ...expected });
  });
});

describe("isBoundToPhone", () => {
  it.each([
    [
      "a DPoP session",
      true,
      new DpopConnectionCredential({ accessToken: "a", expiresAtEpochMs: 0 }),
    ],
    ["a bearer session", false, new BearerConnectionCredential({ token: "t" })],
  ])("reads %s as bound: %s", (_name, bound, credential) => {
    expect(isBoundToPhone(credential)).toBe(bound);
  });
});
