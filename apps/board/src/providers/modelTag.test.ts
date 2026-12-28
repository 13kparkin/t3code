import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import {
  canonicalInstanceId,
  createDriverLookup,
  type ModelTagProvider,
  resolveAgentModelTag,
} from "./modelTag";

const PROVIDERS: ReadonlyArray<ModelTagProvider> = [
  {
    driver: ProviderDriverKind.make("claudeAgent"),
    models: [
      {
        slug: "claude-opus-4-6",
        name: "Claude Opus 4.6",
        aliases: ["opus-latest"],
        isCustom: false,
        capabilities: null,
      },
      {
        slug: "openrouter/anthropic/claude-sonnet-4-6",
        name: "Anthropic: Claude Sonnet 4.6",
        subProvider: "Anthropic",
        isCustom: false,
        capabilities: null,
      },
    ],
  },
  {
    driver: ProviderDriverKind.make("codex"),
    models: [
      {
        slug: "gpt-5.4",
        name: "GPT-5.4",
        shortName: "5.4",
        isCustom: false,
        capabilities: null,
      },
    ],
  },
];

describe("canonicalInstanceId and createDriverLookup", () => {
  it("strips board-orchestrator- and board-agents- prefixes when looking up drivers", () => {
    expect(canonicalInstanceId("claudeAgent")).toBe("claudeAgent");
    expect(canonicalInstanceId("board-orchestrator-claudeAgent")).toBe("claudeAgent");
    expect(canonicalInstanceId("board-agents-claudeAgent")).toBe("claudeAgent");

    const lookup = createDriverLookup([
      {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        driver: ProviderDriverKind.make("claudeAgent"),
      },
      {
        instanceId: ProviderInstanceId.make("codex-work"),
        driver: ProviderDriverKind.make("codex"),
      },
    ]);
    expect(lookup("claudeAgent")).toBe("claudeAgent");
    expect(lookup("board-orchestrator-claudeAgent")).toBe("claudeAgent");
    expect(lookup("board-agents-claudeAgent")).toBe("claudeAgent");
    expect(lookup("board-agents-codex-work")).toBe("codex");
    expect(lookup("missing")).toBeNull();
  });
});

describe("resolveAgentModelTag", () => {
  it("returns null for missing or blank models", () => {
    expect(resolveAgentModelTag({ model: null })).toBeNull();
    expect(resolveAgentModelTag({ model: undefined })).toBeNull();
    expect(resolveAgentModelTag({ model: "   " })).toBeNull();
  });

  it("uses catalog shortName and full name, resolves aliases, and strips subProvider prefixes", () => {
    expect(
      resolveAgentModelTag({
        model: "claude-opus-4-6",
        driver: "claudeAgent",
        providers: PROVIDERS,
      }),
    ).toEqual({ short: "Opus 4.6", full: "Claude Opus 4.6", slug: "claude-opus-4-6" });

    expect(
      resolveAgentModelTag({
        model: "opus-latest",
        driver: "claudeAgent",
        providers: PROVIDERS,
      }),
    ).toEqual({ short: "Opus 4.6", full: "Claude Opus 4.6", slug: "opus-latest" });

    expect(
      resolveAgentModelTag({
        model: "openrouter/anthropic/claude-sonnet-4-6",
        driver: "claudeAgent",
        providers: PROVIDERS,
      }),
    ).toEqual({
      short: "Sonnet 4.6",
      full: "Anthropic: Claude Sonnet 4.6",
      slug: "openrouter/anthropic/claude-sonnet-4-6",
    });

    expect(
      resolveAgentModelTag({
        model: "acme-llama",
        driver: "claudeAgent",
        providers: [
          {
            driver: ProviderDriverKind.make("claudeAgent"),
            models: [
              {
                slug: "acme-llama",
                name: "Acme/Llama 4",
                subProvider: "Acme",
                isCustom: false,
                capabilities: null,
              },
            ],
          },
        ],
      }),
    ).toEqual({
      short: "Llama 4",
      full: "Acme/Llama 4",
      slug: "acme-llama",
    });

    expect(
      resolveAgentModelTag({
        model: "gpt-5.4",
        driver: "codex",
        providers: PROVIDERS,
      }),
    ).toEqual({ short: "5.4", full: "GPT-5.4", slug: "gpt-5.4" });
  });

  it("falls back to formatModelSlugName and driver short names when no catalog entry matches", () => {
    expect(
      resolveAgentModelTag({
        model: "claude-opus-5-5",
        driver: "claudeAgent",
      }),
    ).toEqual({ short: "Opus 5.5", full: "Claude Opus 5.5", slug: "claude-opus-5-5" });

    expect(
      resolveAgentModelTag({
        model: "gpt-5.3-codex",
        driver: "codex",
      }),
    ).toEqual({ short: "5.3 Codex", full: "GPT-5.3-Codex", slug: "gpt-5.3-codex" });

    expect(
      resolveAgentModelTag({
        model: "my-custom-model",
        driver: null,
      }),
    ).toEqual({ short: "my-custom-model", full: "my-custom-model", slug: "my-custom-model" });
  });
});
