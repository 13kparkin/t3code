import type { ComponentType } from "react";

import { ProjectsScreen } from "../board/ProjectsScreen";
import { RunningScreen } from "../board/RunningScreen";
import { TodoScreen } from "../board/TodoScreen";
import { ChatScreen } from "../chat/ChatScreen";
import { ForYouScreen } from "../foryou/ForYouScreen";
import {
  type Icon,
  IconChat,
  IconForYou,
  IconProjects,
  IconRunning,
  IconSettings,
  IconTodo,
} from "../icons";
import { NotificationSettings } from "../notifications/NotificationSettings";

export interface PhoneTab {
  readonly name: "For you" | "To do" | "Running" | "Projects" | "Chat" | "Settings";
  readonly icon: Icon;
  readonly component: ComponentType;
  readonly phoneOnly?: true;
}

export const PHONE_TABS: ReadonlyArray<PhoneTab> = [
  { name: "For you", icon: IconForYou, component: ForYouScreen },
  { name: "To do", icon: IconTodo, component: TodoScreen, phoneOnly: true },
  { name: "Running", icon: IconRunning, component: RunningScreen },
  { name: "Projects", icon: IconProjects, component: ProjectsScreen, phoneOnly: true },
  { name: "Chat", icon: IconChat, component: ChatScreen },
  { name: "Settings", icon: IconSettings, component: NotificationSettings },
];

export const WIDE_TABS = PHONE_TABS.filter((tab) => !tab.phoneOnly);
