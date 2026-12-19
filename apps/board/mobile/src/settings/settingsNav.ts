import type { SettingsPage } from "@agent-board/app/domain/settingsPages";
import { Atom } from "effect/reactivity";

export type PhoneSettingsPage = SettingsPage | "usage";

/** Mobile Settings page ids in desktop nav order, with Usage placed after Integrations. */
export const PHONE_SETTINGS_PAGE_IDS: ReadonlyArray<PhoneSettingsPage> = [
  "worktrees",
  "cleanup",
  "automations",
  "integrations",
  "usage",
  "updates",
  "reviews",
  "roles",
  "text",
  "voice",
  "phone",
];

/** The Settings page the user opened, or null for the list. Kept while other tabs are shown. */
export type SettingsNavState = PhoneSettingsPage | null;

export const settingsPageAtom = Atom.make<SettingsNavState>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("phone-settings-page"),
);

export const SETTINGS_NAV_DP = 200;
export const SETTINGS_DETAIL_MIN_DP = 360;

export type SettingsLayout = "stack" | "split";

export const settingsLayout = (containerWidth: number): SettingsLayout =>
  containerWidth >= SETTINGS_NAV_DP + SETTINGS_DETAIL_MIN_DP ? "split" : "stack";

export type SettingsView =
  | { readonly kind: "measuring" }
  | { readonly kind: "list" }
  | { readonly kind: "detail"; readonly page: PhoneSettingsPage }
  | { readonly kind: "split"; readonly page: PhoneSettingsPage };

/** What the Settings tab shows. A split with nothing picked shows the first page without picking it. */
export function settingsView(
  containerWidth: number | null,
  page: SettingsNavState,
  first: PhoneSettingsPage,
): SettingsView {
  if (containerWidth === null) return { kind: "measuring" };
  if (settingsLayout(containerWidth) === "split") return { kind: "split", page: page ?? first };
  return page === null ? { kind: "list" } : { kind: "detail", page };
}
