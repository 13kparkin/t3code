import type { Notification, NotificationRequestInput } from "expo-notifications";

import { boardKey } from "../board/boardAtoms";

/** The phone's notification channel. The desktop and BoardMessagingService.kt name it too. */
export const CHANNEL = "board-alerts";

/**
 * A notification's data: `route` is `foryou/<board folder>/<id>`, `ticket/<board folder>/<key>` or
 * `agent/<board folder>/<threadId>`, and `project` is the project's workspace root on the PC.
 * The phone's own "You missed some board events" notification has the bare route `foryou` and no project.
 */
export interface RouteData {
  readonly route: string;
  readonly project?: string | undefined;
}

/** `board` is the board's key, so two projects with the same board folder stay apart. */
export interface NotificationRoute {
  readonly kind: keyof typeof ROUTE_TAB;
  readonly board: string;
  readonly id: string;
}

export const ROUTE_TAB = {
  foryou: "For you",
  ticket: "Running",
  agent: "Running",
} as const;

const isRouteKind = (kind: string): kind is NotificationRoute["kind"] =>
  Object.hasOwn(ROUTE_TAB, kind);

// No board key is empty, so this opens the For you tab and no item.
const FOR_YOU_TAB: NotificationRoute = { kind: "foryou", board: "", id: "" };

export function parseRoute({ route, project = "" }: RouteData): NotificationRoute | null {
  if (route === "foryou") return FOR_YOU_TAB;
  const [kind = "", folder = "", ...rest] = route.split("/");
  const id = rest.join("/");
  return isRouteKind(kind) && project !== "" && folder !== "" && id !== ""
    ? { kind, board: boardKey(project, folder), id }
    : null;
}

export const routeText = ({ kind, board, id }: NotificationRoute) => `${kind}/${board}/${id}`;

/** T3 mobile's foreground rule: show every notification except one for the item already on screen. */
export const shouldShow = (route: NotificationRoute | null, onScreen: ReadonlySet<string>) =>
  route === null || !onScreen.has(routeText(route));

/**
 * expo shows a data-only push itself while the app is not in front, and in front only reports it.
 * The copy goes through the notification handler, so `shouldShow` still decides. A copy is not a push, so it is not copied again.
 */
export function foregroundCopy({ request }: Notification): NotificationRequestInput | null {
  const { trigger, content } = request;
  const remote = trigger !== null && "remoteMessage" in trigger ? trigger.remoteMessage : undefined;
  if (remote?.notification !== null) return null;
  return {
    identifier: request.identifier,
    content: { title: content.title, body: content.body, data: content.data },
    trigger: { channelId: CHANNEL },
  };
}
