import { pageTitle } from "@agent-board/app/domain/settingsPages";
import type { SettingsInput } from "@agent-board/app/settings/settingsModel";
import type { EnvironmentId, ServerSettings } from "@t3tools/contracts";
import type { ComponentType } from "react";

import {
  type Icon,
  IconAutomations,
  IconCleanup,
  IconIntegrations,
  IconPhone,
  IconReviews,
  IconRoles,
  IconTextModels,
  IconUpdates,
  IconUsage,
  IconVoice,
  IconWorktrees,
} from "../icons";
import { AutomationsPage } from "./pages/AutomationsPage";
import { CleanupPage } from "./pages/CleanupPage";
import { IntegrationsPage } from "./pages/IntegrationsPage";
import { PhonePage } from "./pages/PhonePage";
import { ReviewsPage } from "./pages/ReviewsPage";
import { RolesPage } from "./pages/RolesPage";
import { TextModelsPage } from "./pages/TextModelsPage";
import { UpdatesPage } from "./pages/UpdatesPage";
import { UsagePage } from "./pages/UsagePage";
import { VoicePage } from "./pages/VoicePage";
import { WorktreesPage } from "./pages/WorktreesPage";
import { PHONE_SETTINGS_PAGE_IDS, type PhoneSettingsPage } from "./settingsNav";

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

const PAGE_REGISTRY = {
  worktrees: {
    id: "worktrees",
    title: pageTitle("worktrees"),
    icon: IconWorktrees,
    needs: "engine",
    Page: WorktreesPage,
  },
  cleanup: {
    id: "cleanup",
    title: pageTitle("cleanup"),
    icon: IconCleanup,
    needs: "engine",
    Page: CleanupPage,
  },
  automations: {
    id: "automations",
    title: pageTitle("automations"),
    icon: IconAutomations,
    needs: "engine",
    Page: AutomationsPage,
  },
  integrations: {
    id: "integrations",
    title: pageTitle("integrations"),
    icon: IconIntegrations,
    needs: "engine",
    Page: IntegrationsPage,
  },
  usage: {
    id: "usage",
    title: "Usage",
    icon: IconUsage,
    needs: "nothing",
    Page: UsagePage,
  },
  updates: {
    id: "updates",
    title: pageTitle("updates"),
    icon: IconUpdates,
    needs: "engine",
    Page: UpdatesPage,
  },
  reviews: {
    id: "reviews",
    title: pageTitle("reviews"),
    icon: IconReviews,
    needs: "nothing",
    Page: ReviewsPage,
  },
  roles: {
    id: "roles",
    title: pageTitle("roles"),
    icon: IconRoles,
    needs: "engine",
    Page: RolesPage,
  },
  text: {
    id: "text",
    title: pageTitle("text"),
    icon: IconTextModels,
    needs: "engine",
    Page: TextModelsPage,
  },
  voice: {
    id: "voice",
    title: pageTitle("voice"),
    icon: IconVoice,
    needs: "engine",
    Page: VoicePage,
  },
  phone: {
    id: "phone",
    title: pageTitle("phone"),
    icon: IconPhone,
    needs: "nothing",
    Page: PhonePage,
  },
} satisfies Record<PhoneSettingsPage, PageEntry>;

/** Every desktop Settings page plus Usage, in desktop nav order. */
export const PHONE_SETTINGS_PAGES: ReadonlyArray<PageEntry> = PHONE_SETTINGS_PAGE_IDS.map(
  (id) => PAGE_REGISTRY[id],
);
