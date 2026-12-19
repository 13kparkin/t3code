/** The desktop Settings pages, in the desktop nav's order. Mobile adds its own "usage". */
export const SETTINGS_PAGES = [
  { id: "worktrees", title: "Worktrees" },
  { id: "cleanup", title: "Cleanup" },
  { id: "automations", title: "Automations" },
  { id: "integrations", title: "Integrations" },
  { id: "updates", title: "Updates" },
  { id: "reviews", title: "Reviews" },
  { id: "roles", title: "Roles" },
  { id: "text", title: "Text models" },
  { id: "voice", title: "Voice" },
  { id: "phone", title: "Phone" },
] as const;

export type SettingsPage = (typeof SETTINGS_PAGES)[number]["id"];

export const pageTitle = (page: SettingsPage) =>
  SETTINGS_PAGES.find((entry) => entry.id === page)?.title ?? "";
