import {
  type ProviderUsage,
  UNAVAILABLE_DASH,
  type UsageSegment,
} from "@agent-board/app/usage/usage";

export type UsageRowView =
  | { readonly kind: "unavailable"; readonly reason: string }
  | { readonly kind: "windows"; readonly rows: ReadonlyArray<UsageSegment> };

export function usageRowView(provider: ProviderUsage): UsageRowView {
  const unavailable = provider.segments.find((segment) => segment.text === UNAVAILABLE_DASH);
  if (unavailable !== undefined) {
    return { kind: "unavailable", reason: unavailable.title };
  }
  return { kind: "windows", rows: provider.segments };
}
