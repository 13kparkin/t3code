import { classifyMarkdownImageSource } from "@t3tools/shared/markdownLinks";

export interface MediaHost {
  readonly environmentId: string;
  readonly threadId: string;
}

export type MarkdownTrust = "trusted" | "other" | "file";

export type ResolvedChatImage =
  | { readonly kind: "direct"; readonly uri: string }
  | { readonly kind: "host"; readonly host: MediaHost; readonly path: string }
  | { readonly kind: "fallback" };

/**
 * Classifies a markdown image URL for mobile chat while refusing untrusted text and host paths
 * when no media host is available.
 */
export function resolveChatImageSource(
  url: string | null | undefined,
  trust: MarkdownTrust | undefined,
  host: MediaHost | null,
): ResolvedChatImage {
  if (trust !== "trusted") return { kind: "fallback" };
  const source = classifyMarkdownImageSource(url);
  if (source._tag === "Direct") return { kind: "direct", uri: source.uri };
  if (source._tag === "WorkspaceFile" && host !== null) {
    return { kind: "host", host, path: source.path };
  }
  return { kind: "fallback" };
}
