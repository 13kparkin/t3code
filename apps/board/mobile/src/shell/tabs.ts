import type { ComponentType } from "react";

import { ProjectsScreen } from "../board/ProjectsScreen";
import { RunningScreen } from "../board/RunningScreen";
import { TodoScreen } from "../board/TodoScreen";
import { BrowserScreen } from "../browser";
import { ChatScreen } from "../chat/ChatScreen";
import { ForYouScreen } from "../foryou/ForYouScreen";
import {
  type Icon,
  IconBrowser,
  IconChat,
  IconForYou,
  IconProjects,
  IconRunning,
  IconSettings,
  IconTodo,
} from "../icons";
import { SettingsScreen } from "../settings/SettingsScreen";

export interface PhoneTab {
  readonly name: "For you" | "To do" | "Running" | "Projects" | "Browser" | "Chat" | "Settings";
  readonly icon: Icon;
  readonly component: ComponentType;
  readonly phoneOnly?: true;
  readonly wideOnly?: true;
}

export const ALL_TABS: ReadonlyArray<PhoneTab> = [
  { name: "For you", icon: IconForYou, component: ForYouScreen },
  { name: "To do", icon: IconTodo, component: TodoScreen, phoneOnly: true },
  { name: "Running", icon: IconRunning, component: RunningScreen },
  { name: "Projects", icon: IconProjects, component: ProjectsScreen, phoneOnly: true },
  { name: "Browser", icon: IconBrowser, component: BrowserScreen, wideOnly: true },
  { name: "Chat", icon: IconChat, component: ChatScreen },
  { name: "Settings", icon: IconSettings, component: SettingsScreen },
];

export const PHONE_TABS = ALL_TABS.filter((tab) => !tab.wideOnly);
export const WIDE_TABS = ALL_TABS.filter((tab) => !tab.phoneOnly);
