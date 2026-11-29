import { boardKey } from "../board/boardAtoms";

/**
 * A notification's data: `route` is `foryou/<board folder>/<id>`, `ticket/<board folder>/<key>` or
 * `agent/<board folder>/<threadId>`, and `project` is the project's workspace root on the PC.
 */
export interface RouteData {
  readonly route: string;
  readonly project: string;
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

export function parseRoute({ route, project }: RouteData): NotificationRoute | null {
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
