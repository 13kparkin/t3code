/** A notification's `data.route`: `foryou/<board>/<id>`, `ticket/<board>/<key>` or `agent/<board>/<threadId>`. */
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

export function parseRoute(route: string): NotificationRoute | null {
  const [kind = "", board = "", ...rest] = route.split("/");
  const id = rest.join("/");
  return isRouteKind(kind) && board !== "" && id !== "" ? { kind, board, id } : null;
}

export const routeText = ({ kind, board, id }: NotificationRoute) => `${kind}/${board}/${id}`;

/** T3 mobile's foreground rule: show every notification except one for the item already on screen. */
export const shouldShow = (route: NotificationRoute | null, onScreen: ReadonlySet<string>) =>
  route === null || !onScreen.has(routeText(route));
