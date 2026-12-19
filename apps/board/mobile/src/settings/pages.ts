import { pageTitle } from "@agent-board/app/domain/settingsPages";
import type { SettingsInput } from "@agent-board/app/settings/settingsModel";
import type { EnvironmentId, ServerSettings } from "@t3tools/contracts";
import type { ComponentType } from "react";

import {
  type Icon,
  IconCleanup,
  IconPhone,
  IconUpdates,
  IconUsage,
  IconVoice,
  IconWorktrees,
} from "../icons";
import { CleanupPage } from "./pages/CleanupPage";
import { PhonePage } from "./pages/PhonePage";
import { UpdatesPage } from "./pages/UpdatesPage";
import { UsagePage } from "./pages/UsagePage";
import { VoicePage } from "./pages/VoicePage";
import { WorktreesPage } from "./pages/WorktreesPage";
import type { PhoneSettingsPage } from "./settingsNav";

/** What a page that edits engine settings receives; the shell renders it only once they exist. */
export interface EnginePageProps {
  readonly environmentId: EnvironmentId;
  readonly settings: ServerSettings;
  readonly save: (input: SettingsInput) => void;
}

export type PageEntry = {
  readonly id: PhoneSettingsPage;
  readonly title: string;
  readonly icon: Icon;
} & (
  | { readonly needs: "engine"; readonly Page: ComponentType<EnginePageProps> }
  | { readonly needs: "nothing"; readonly Page: ComponentType }
);

/** In the desktop's order, with Usage added for mobile. Subsequent commits register every section. */
export const PHONE_SETTINGS_PAGES: ReadonlyArray<PageEntry> = [
  {
    id: "worktrees",
    title: pageTitle("worktrees"),
    icon: IconWorktrees,
    needs: "engine",
    Page: WorktreesPage,
  },
  {
    id: "cleanup",
    title: pageTitle("cleanup"),
    icon: IconCleanup,
    needs: "engine",
    Page: CleanupPage,
  },
  {
    id: "updates",
    title: pageTitle("updates"),
    icon: IconUpdates,
    needs: "engine",
    Page: UpdatesPage,
  },
  { id: "voice", title: pageTitle("voice"), icon: IconVoice, needs: "engine", Page: VoicePage },
  { id: "usage", title: "Usage", icon: IconUsage, needs: "nothing", Page: UsagePage },
  { id: "phone", title: pageTitle("phone"), icon: IconPhone, needs: "nothing", Page: PhonePage },
];
