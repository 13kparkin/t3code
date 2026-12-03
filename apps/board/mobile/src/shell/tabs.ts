import type { ComponentType } from "react";

import { ProjectsScreen } from "../board/ProjectsScreen";
import { RunningScreen } from "../board/RunningScreen";
import { ChatScreen } from "../chat/ChatScreen";
import { ForYouScreen } from "../foryou/ForYouScreen";
import { type Icon, IconChat, IconForYou, IconProjects, IconRunning, IconSettings } from "../icons";
import { NotificationSettings } from "../notifications/NotificationSettings";

export interface PhoneTab {
  readonly name: "For you" | "Running" | "Projects" | "Chat" | "Settings";
  readonly icon: Icon;
  readonly component: ComponentType;
}

export const PHONE_TABS: ReadonlyArray<PhoneTab> = [
  { name: "For you", icon: IconForYou, component: ForYouScreen },
  { name: "Running", icon: IconRunning, component: RunningScreen },
  { name: "Projects", icon: IconProjects, component: ProjectsScreen },
  { name: "Chat", icon: IconChat, component: ChatScreen },
  { name: "Settings", icon: IconSettings, component: NotificationSettings },
];

/** The wide layout's sidebar lists the boards itself, so it has no Projects tab. */
export const WIDE_TABS = PHONE_TABS.filter((tab) => tab.name !== "Projects");
