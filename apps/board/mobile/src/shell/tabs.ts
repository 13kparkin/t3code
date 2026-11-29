import type { ComponentType } from "react";

import { RunningScreen } from "../board/RunningScreen";
import { ChatScreen } from "../chat/ChatScreen";
import { ForYouScreen } from "../foryou/ForYouScreen";
import { type Icon, IconChat, IconForYou, IconRunning, IconSettings } from "../icons";
import { NotificationSettings } from "../notifications/NotificationSettings";

export interface PhoneTab {
  readonly name: "For you" | "Running" | "Chat" | "Settings";
  readonly icon: Icon;
  readonly component: ComponentType;
}

export const PHONE_TABS: ReadonlyArray<PhoneTab> = [
  { name: "For you", icon: IconForYou, component: ForYouScreen },
  { name: "Running", icon: IconRunning, component: RunningScreen },
  { name: "Chat", icon: IconChat, component: ChatScreen },
  { name: "Settings", icon: IconSettings, component: NotificationSettings },
];
