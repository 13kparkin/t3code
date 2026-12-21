import { type BottomTabBarProps, createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { COLORS } from "@agent-board/app/theme/tokens";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { type ComponentProps, useContext, useLayoutEffect, useState } from "react";
import { View } from "react-native";

import { BrowserSheet, closeBrowserSheet } from "../browser";
import { forYouOpenCountAtom, startTabAtom } from "../foryou/forYouAtoms";
import { pushSyncAtom } from "../notifications/register";
import { ROUTE_TAB } from "../notifications/routes";
import { notificationRouteAtom, routedBoardAtom } from "../notifications/routing";
import { styles } from "../styles";
import { LoadingScreen } from "./LoadingScreen";
import { PhoneSidebar } from "./PhoneSidebar";
import { RefusedNotice } from "./RefusedNotice";
import { PHONE_TABS, type PhoneTab, WIDE_TABS } from "./tabs";
import { useWide } from "./useWide";

const Tab = createBottomTabNavigator();
const STARTED = Atom.make(null).pipe(Atom.withLabel("phone-start-tab:started"));

const renderSidebar = (props: BottomTabBarProps) => <PhoneSidebar {...props} />;

const screenLayout: ComponentProps<typeof Tab.Navigator>["screenLayout"] = ({
  route,
  navigation,
  children,
}) => (
  <View style={styles.fill}>
    {route.name !== "Settings" && (
      <RefusedNotice onOpenSettings={() => navigation.navigate("Settings")} />
    )}
    {children}
  </View>
);

const tabIcon =
  (TabIcon: PhoneTab["icon"]) =>
  ({ color, size }: { color: string; size: number }) => <TabIcon color={color} size={size} />;

/** Opens once on the tab `startTabAtom` picks, then stops reading it, so its file poll ends. */
export function Tabs() {
  const registry = useContext(RegistryContext);
  const [initial, setInitial] = useState<PhoneTab["name"] | null>(null);
  const start = useAtomValue(initial === null ? startTabAtom : STARTED);
  const openCount = useAtomValue(forYouOpenCountAtom);
  const route = useAtomValue(notificationRouteAtom);
  useAtomValue(routedBoardAtom);
  useAtomValue(pushSyncAtom);
  const wide = useWide();
  useLayoutEffect(() => {
    if (wide) closeBrowserSheet(registry);
  }, [registry, wide]);
  if (initial === null && start !== null)
    setInitial(route === null ? start : ROUTE_TAB[route.kind]);
  if (initial === null) return <LoadingScreen text="Reading your boards" />;
  return (
    <>
      <Tab.Navigator
        initialRouteName={initial}
        screenLayout={screenLayout}
        {...(wide ? { tabBar: renderSidebar } : {})}
        screenOptions={{
          tabBarPosition: wide ? "left" : "bottom",
          headerShown: false,
          tabBarInactiveTintColor: COLORS.faint,
          tabBarBadgeStyle: { color: COLORS.bg },
        }}
      >
        {(wide ? WIDE_TABS : PHONE_TABS).map(({ name, icon, component }) => (
          <Tab.Screen
            key={name}
            name={name}
            component={component}
            options={{
              tabBarIcon: tabIcon(icon),
              tabBarBadge: name === "For you" && openCount > 0 ? openCount : undefined,
              tabBarHideOnKeyboard: name === "Chat",
            }}
          />
        ))}
      </Tab.Navigator>
      {!wide && <BrowserSheet />}
    </>
  );
}
