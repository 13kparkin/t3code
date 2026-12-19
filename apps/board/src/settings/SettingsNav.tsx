import {
  ArrowLeft,
  Bot,
  CalendarClock,
  Download,
  GitBranch,
  ListChecks,
  Mic,
  Plug,
  Smartphone,
  Trash2,
  Type,
} from "lucide-react";
import type { ReactNode } from "react";

import { SETTINGS_PAGES, type SettingsPage, pageTitle } from "../domain/settingsPages";
import { SidebarRow } from "../sidebar/SidebarRow";

export { type SettingsPage, pageTitle };

const ICONS = {
  worktrees: <GitBranch className="size-3.5" />,
  cleanup: <Trash2 className="size-3.5" />,
  automations: <CalendarClock className="size-3.5" />,
  integrations: <Plug className="size-3.5" />,
  updates: <Download className="size-3.5" />,
  reviews: <ListChecks className="size-3.5" />,
  roles: <Bot className="size-3.5" />,
  text: <Type className="size-3.5" />,
  voice: <Mic className="size-3.5" />,
  phone: <Smartphone className="size-3.5" />,
} as const satisfies Record<SettingsPage, ReactNode>;

export function SettingsNav({
  page,
  onPage,
  onBack,
}: {
  page: SettingsPage;
  onPage: (page: SettingsPage) => void;
  onBack: () => void;
}) {
  return (
    <nav
      aria-label="Settings"
      className="flex min-h-0 flex-col gap-1 border-r border-line bg-sidebar px-2.5 py-3"
    >
      <SidebarRow icon={<ArrowLeft className="size-3.5" />} title="Back to app" onClick={onBack} />
      <p className="px-2 pt-3 pb-1 text-[13px] font-medium text-muted">Settings</p>
      {SETTINGS_PAGES.map((entry) => (
        <SidebarRow
          key={entry.id}
          icon={ICONS[entry.id]}
          title={entry.title}
          selected={page === entry.id}
          onClick={() => onPage(entry.id)}
        />
      ))}
    </nav>
  );
}
