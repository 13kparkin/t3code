import {
  AVAILABLE_CONNECTION_STATE,
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionTarget,
  ConnectionBlockedError,
  type ConnectionRoute,
  ConnectionTransientError,
  DpopConnectionCredential,
  type SupervisorConnectionPhase,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import { isBoundToPhone, pairedEngineStatus } from "./status";

const environmentId = EnvironmentId.make("desk");
const revoked = new ConnectionBlockedError({
  reason: "authentication",
  detail: "Pairing revoked.",
});
const timedOut = new ConnectionTransientError({ reason: "timeout", detail: "No answer." });

const route = (httpBaseUrl: string): ConnectionRoute => {
  const common = { environmentId, label: "Desk PC", connectionId: httpBaseUrl };
  return {
    target: new BearerConnectionTarget(common),
    profile: Option.some(
      new BearerConnectionProfile({ ...common, httpBaseUrl, wsBaseUrl: httpBaseUrl }),
    ),
  };
};
const lan = route("http://192.168.1.20:3773/");
const tunnel = route("https://desk.t3coderelay.com/");
const tailnet = route("https://desk.tail1.ts.net/");

describe("pairedEngineStatus", () => {
  it.each<[SupervisorConnectionPhase, ConnectionBlockedError | null, object]>([
    ["available", null, { kind: "connecting", lanOnlyOutage: false }],
    ["connecting", null, { kind: "connecting", lanOnlyOutage: false }],
    ["connected", null, { kind: "connected" }],
    ["offline", null, { kind: "reconnecting", lanOnlyOutage: false }],
    ["backoff", null, { kind: "reconnecting", lanOnlyOutage: false }],
    ["blocked", revoked, { kind: "refused", detail: "Pairing revoked." }],
  ])("maps %s to its header status", (phase, lastFailure, expected) => {
    expect(
      pairedEngineStatus(
        environmentId,
        "Desk PC",
        { ...AVAILABLE_CONNECTION_STATE, phase, lastFailure },
        [tunnel],
      ),
    ).toEqual({ environmentId, label: "Desk PC", ...expected });
  });

  it.each<
    [string, boolean, SupervisorConnectionPhase, ConnectionTransientError | null, ConnectionRoute[]]
  >([
    ["a failed LAN pairing", true, "backoff", timedOut, [lan]],
    ["its next retry", true, "connecting", timedOut, [lan]],
    ["a LAN pairing with no network", true, "offline", null, [lan]],
    ["its first attempt", false, "connecting", null, [lan]],
    ["a session just lost", false, "backoff", null, [lan]],
    ["a Tailscale IP", true, "backoff", timedOut, [route("http://100.101.102.103:3773/")]],
    ["a Tailscale name", true, "backoff", timedOut, [tailnet]],
    ["a tunnel", false, "backoff", timedOut, [tunnel]],
    ["a tunnel that learned Tailscale", false, "backoff", timedOut, [tailnet, tunnel]],
  ])("reads %s as a LAN-only outage: %s", (_name, lanOnlyOutage, phase, lastFailure, routes) => {
    expect(
      pairedEngineStatus(
        environmentId,
        "Desk PC",
        { ...AVAILABLE_CONNECTION_STATE, phase, lastFailure },
        routes,
      ),
    ).toMatchObject({ lanOnlyOutage });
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
