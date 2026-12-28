import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import {
  agentStatus,
  instanceMutation,
  readsUsage,
  usageAccessAllowed,
  usageLine,
} from "./agentProviders";

// SAFETY: only the fields these helpers read are filled in.
const provider = (overrides: Partial<ServerProvider>): ServerProvider =>
  ({
    instanceId: "kiro",
    driver: "kiro",
    enabled: true,
    installed: true,
    auth: { status: "authenticated" },
    ...overrides,
  }) as ServerProvider;

describe("a provider card's status", () => {
  it.each([
    ["off", { enabled: false, installed: false }, "Off"],
    ["not installed", { installed: false }, "Not installed"],
    ["unavailable", { availability: "unavailable" }, "Unavailable"],
    ["signed out", { auth: { status: "unauthenticated" } }, "Signed out"],
    ["unknown sign-in", { auth: { status: "unknown" } }, "Sign-in unknown"],
    ["ready", {}, "Ready"],
  ] as const)("Given a provider that is %s, then the pill reads %s", (_name, overrides, label) => {
    expect(agentStatus(provider(overrides)).label).toBe(label);
  });
});

describe("turning a provider on or off", () => {
  const settings: Pick<ServerSettings, "providerInstances"> = {
    providerInstances: {
      [ProviderInstanceId.make("codex")]: {
        driver: ProviderDriverKind.make("codex"),
        displayName: "Work",
        enabled: true,
      },
    },
  };

  it("Given a saved instance, when switched off, then only its enabled flag changes", () => {
    expect(
      instanceMutation(
        settings,
        provider({
          instanceId: ProviderInstanceId.make("codex"),
          driver: ProviderDriverKind.make("codex"),
        }),
        { enabled: false },
      ),
    ).toEqual({
      operation: "upsert",
      instanceId: "codex",
      instance: { driver: "codex", displayName: "Work", enabled: false },
    });
  });

  it("Given a default instance with no saved entry, when switched off, then it is saved from its driver", () => {
    expect(instanceMutation(settings, provider({}), { enabled: false })).toMatchObject({
      instance: {
        driver: "kiro",
        enabled: false,
      },
    });
  });
});

describe("a provider card's usage line", () => {
  it("Given a provider that reports no usage limits, then the line says so by name", () => {
    expect(usageLine(provider({ displayName: "Kiro" }), 0)).toBe("Kiro reports no usage limits.");
  });
});

describe("a provider card's Usage access", () => {
  it.each(["antigravity", "claudeAgent", "codex", "cursor", "opencode", "grok", "pi", "muse"])(
    "Given a %s provider, then the card offers Usage access",
    (driver) => {
      expect(readsUsage(provider({ driver: ProviderDriverKind.make(driver) }))).toBe(true);
    },
  );

  it("Given a driver that reads no usage, then the card offers none", () => {
    expect(readsUsage(provider({}))).toBe(false);
  });

  it("Given a driver that reads no usage but whose limits need Usage access, then the card offers it", () => {
    expect(
      readsUsage(
        provider({
          usageLimits: {
            checkedAt: "2026-11-19T10:00:00.000Z",
            windows: [],
            needsUsageAccess: true,
          },
        }),
      ),
    ).toBe(true);
  });

  it("Given saved settings, then the switch is on only for allowed", () => {
    const saved = (
      usageAccess?: "allowed" | "denied",
    ): Pick<ServerSettings, "providerInstances"> => ({
      providerInstances: {
        [ProviderInstanceId.make("kiro")]: {
          driver: ProviderDriverKind.make("kiro"),
          ...(usageAccess === undefined ? {} : { usageAccess }),
        },
      },
    });

    expect(usageAccessAllowed(saved("allowed"), provider({}))).toBe(true);
    expect(usageAccessAllowed(saved("denied"), provider({}))).toBe(false);
    expect(usageAccessAllowed(saved(), provider({}))).toBe(false);
    expect(usageAccessAllowed({ providerInstances: {} }, provider({}))).toBe(false);
  });

  it("Given a saved instance, when Usage access is turned on, then only usageAccess changes", () => {
    const settings: Pick<ServerSettings, "providerInstances"> = {
      providerInstances: {
        [ProviderInstanceId.make("codex")]: {
          driver: ProviderDriverKind.make("codex"),
          displayName: "Work",
          enabled: true,
        },
      },
    };

    expect(
      instanceMutation(
        settings,
        provider({
          instanceId: ProviderInstanceId.make("codex"),
          driver: ProviderDriverKind.make("codex"),
        }),
        { usageAccess: "allowed" },
      ),
    ).toEqual({
      operation: "upsert",
      instanceId: "codex",
      instance: { driver: "codex", displayName: "Work", enabled: true, usageAccess: "allowed" },
    });
  });

  it("Given a provider whose limits need Usage access, then its card line says so", () => {
    expect(
      usageLine(
        provider({
          usageLimits: {
            checkedAt: "2026-11-19T10:00:00.000Z",
            windows: [],
            needsUsageAccess: true,
          },
        }),
        0,
      ),
    ).toBe("Usage access is off. Turn it on in Settings -> Integrations to read usage limits.");
  });
});
