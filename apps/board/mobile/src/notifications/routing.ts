import { useAtomValue } from "@effect/atom-react";
import { createNavigationContainerRef } from "@react-navigation/native";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom, type AtomRegistry } from "effect/reactivity";
import * as Notifications from "expo-notifications";

import { type BoardChoice, boardListAtom, pickedBoardAtom, shownBoardAtom } from "../board/files";
import {
  foregroundCopy,
  type NotificationRoute,
  parseRoute,
  ROUTE_TAB,
  routeText,
  shouldShow,
} from "./routes";

export const navigationRef =
  createNavigationContainerRef<Record<(typeof ROUTE_TAB)[NotificationRoute["kind"]], undefined>>();

/** The item a tapped notification names, until its sheet closes. */
export const notificationRouteAtom = Atom.make<NotificationRoute | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("phone-notification-route"),
);

const onScreen = new Set<string>();

const onScreenAtom = Atom.family((route: string) =>
  Atom.make((get) => {
    onScreen.add(route);
    get.addFinalizer(() => onScreen.delete(route));
  }).pipe(Atom.withLabel(`phone-on-screen:${route}`)),
);
const NOT_ON_SCREEN = Atom.make<void>(undefined).pipe(Atom.withLabel("phone-on-screen:none"));

/** An open sheet marks its item, so a notification for it stays quiet. */
export function useOnScreen(kind: NotificationRoute["kind"], id: string) {
  const shown = useAtomValue(shownBoardAtom);
  useAtomValue(
    shown === null ? NOT_ON_SCREEN : onScreenAtom(routeText({ kind, board: shown.key, id })),
  );
}

export function useRoutedId(choice: BoardChoice, kind: NotificationRoute["kind"]) {
  const route = useAtomValue(notificationRouteAtom);
  return route?.kind === kind && route.board === choice.key ? route.id : null;
}

export const clearRoute = (registry: AtomRegistry.AtomRegistry) =>
  registry.set(notificationRouteAtom, null);

const decodeRouteData = Schema.decodeUnknownOption(
  Schema.Struct({ route: Schema.String, project: Schema.optionalKey(Schema.String) }),
);

// A message sent straight from FCM carries its data payload in content.data, for a tap too.
const routeOf = (notification: Notifications.Notification) => {
  const data = decodeRouteData(notification.request.content.data);
  return Option.isSome(data) ? parseRoute(data.value) : null;
};

const SHOW = {
  shouldShowBanner: true,
  shouldShowList: true,
  shouldPlaySound: true,
  shouldSetBadge: false,
};
const QUIET = {
  shouldShowBanner: false,
  shouldShowList: false,
  shouldPlaySound: false,
  shouldSetBadge: false,
};

/** Mounted by App for its lifetime: the foreground rule, warm taps, and the tap that started the app. */
export const notificationRoutingAtom = Atom.make((get) => {
  const registry = get.registry;
  Notifications.setNotificationHandler({
    handleNotification: (notification) =>
      Promise.resolve(shouldShow(routeOf(notification), onScreen) ? SHOW : QUIET),
  });
  const open = (response: Notifications.NotificationResponse) => {
    const route = routeOf(response.notification);
    if (route === null) return;
    registry.set(notificationRouteAtom, route);
    if (navigationRef.isReady()) navigationRef.navigate(ROUTE_TAB[route.kind]);
  };
  const subscription = Notifications.addNotificationResponseReceivedListener(open);
  const received = Notifications.addNotificationReceivedListener((notification) => {
    const copy = foregroundCopy(notification);
    if (copy === null) return;
    Notifications.scheduleNotificationAsync(copy).catch((cause: unknown) =>
      console.warn("[notifications] foreground push not shown", cause),
    );
  });
  void Notifications.getLastNotificationResponseAsync()
    .then((response) => {
      if (response === null) return;
      open(response);
      return Notifications.clearLastNotificationResponseAsync();
    })
    .catch((cause: unknown) => console.warn("[notifications] cold-start tap not read", cause));
  get.addFinalizer(() => {
    subscription.remove();
    received.remove();
    Notifications.setNotificationHandler(null);
  });
}).pipe(Atom.withLabel("phone-notification-routing"));

/** Mounted with the tabs: shows the routed board once the board list has loaded. */
export const routedBoardAtom = Atom.make((get) => {
  const route = get(notificationRouteAtom);
  const list = get(boardListAtom);
  if (route === null || list === null || list instanceof Error) return;
  const choice = list.boards.find((board) => board.key === route.board);
  if (choice !== undefined) get.set(pickedBoardAtom, choice.key);
}).pipe(Atom.withLabel("phone-routed-board"));
