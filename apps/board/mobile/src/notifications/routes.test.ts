import type {
  FirebaseRemoteMessageNotification,
  Notification,
  NotificationTrigger,
} from "expo-notifications";
import { describe, expect, it } from "vite-plus/test";

import { foregroundCopy, parseRoute, ROUTE_TAB, shouldShow } from "./routes";

const ROOT = "/home/me/repo";
const BOARD = "/home/me/repo/.agentboard/t3-board";

describe("parseRoute", () => {
  it.each([
    ["a For you card", "foryou/t3-board/q-merge-7", "For you", "q-merge-7"],
    ["a ticket", "ticket/t3-board/T-106-7", "Running", "T-106-7"],
    ["an agent", "agent/t3-board/mcp:3f2a", "Running", "mcp:3f2a"],
  ])("reads %s", (_, route, tab, id) => {
    const parsed = parseRoute({ route, project: ROOT });
    expect(parsed).toMatchObject({ board: BOARD, id });
    expect(parsed === null ? null : ROUTE_TAB[parsed.kind]).toBe(tab);
  });

  it("names a different board for the same folder in another project", () => {
    expect(parseRoute({ route: "ticket/t3-board/T-1", project: "/home/me/clone" })?.board).toBe(
      "/home/me/clone/.agentboard/t3-board",
    );
  });

  it("opens the For you tab and no item for the missed-events notification, which has no project", () => {
    const parsed = parseRoute({ route: "foryou" });
    expect(parsed === null ? null : ROUTE_TAB[parsed.kind]).toBe("For you");
    expect(parsed?.board).toBe("");
  });

  it.each([
    ["an unknown kind", "board/t3-board/x", ROOT],
    ["no id", "ticket/t3-board/", ROOT],
    ["no board", "ticket//T-1", ROOT],
    ["an empty route", "", ROOT],
    ["no project", "ticket/t3-board/T-1", ""],
  ])("refuses %s", (_, route, project) => {
    expect(parseRoute({ route, project })).toBeNull();
  });
});

describe("shouldShow", () => {
  const card = parseRoute({ route: "foryou/t3-board/q-merge-7", project: ROOT });
  it.each([
    ["the item on screen", card, [`foryou/${BOARD}/q-merge-7`], false],
    ["another item", card, [`ticket/${BOARD}/T-1`], true],
    [
      "the same id on another board",
      card,
      ["foryou//home/me/clone/.agentboard/t3-board/q-merge-7"],
      true,
    ],
    ["nothing on screen", card, [], true],
    ["a notification with no route", null, [`foryou/${BOARD}/q-merge-7`], true],
  ])("for %s", (_, route, onScreen, shown) => {
    expect(shouldShow(route, new Set(onScreen))).toBe(shown);
  });
});

describe("foregroundCopy", () => {
  const ID = "0:1733000000000%abc";
  const DATA = {
    title: "Merge ready, T-1",
    message: "T3 board",
    channelId: "board-alerts",
    route: "foryou/t3-board/m1",
    project: ROOT,
  };
  const SHOWN: FirebaseRemoteMessageNotification = {
    body: "T3 board",
    bodyLocalizationArgs: null,
    bodyLocalizationKey: null,
    channelId: "board-alerts",
    clickAction: null,
    color: null,
    usesDefaultLightSettings: false,
    usesDefaultSound: true,
    usesDefaultVibrateSettings: false,
    eventTime: null,
    icon: null,
    imageUrl: null,
    lightSettings: null,
    link: null,
    localOnly: false,
    notificationCount: null,
    notificationPriority: null,
    sound: null,
    sticky: false,
    tag: null,
    ticker: null,
    title: "Merge ready, T-1",
    titleLocalizationArgs: null,
    titleLocalizationKey: null,
    vibrateTimings: null,
    visibility: null,
  };
  const push = (notification: FirebaseRemoteMessageNotification | null): NotificationTrigger => ({
    type: "push",
    remoteMessage: {
      collapseKey: null,
      data: DATA,
      from: null,
      messageId: ID,
      messageType: null,
      originalPriority: 1,
      priority: 1,
      sentTime: 0,
      to: null,
      ttl: 0,
      notification,
    },
  });
  // What expo reports for an FCM message: the data map is content.data, as its serializer does.
  const received = (trigger: NotificationTrigger): Notification => ({
    date: 0,
    request: {
      identifier: ID,
      content: {
        title: DATA.title,
        subtitle: null,
        body: DATA.message,
        data: DATA,
        categoryIdentifier: null,
        sound: null,
        threadIdentifier: null,
      },
      trigger,
    },
  });

  it("copies a data-only push with its title, body, route data and the board channel", () => {
    expect(foregroundCopy(received(push(null)))).toEqual({
      identifier: ID,
      content: { title: "Merge ready, T-1", body: "T3 board", data: DATA },
      trigger: { channelId: "board-alerts" },
    });
  });

  it.each([
    ["a notification push, which expo already shows", push(SHOWN)],
    ["its own local copy", { channelId: "board-alerts" }],
    ["a push with no Firebase message", { type: "push" }],
  ] satisfies ReadonlyArray<[string, NotificationTrigger]>)("leaves %s alone", (_, trigger) => {
    expect(foregroundCopy(received(trigger))).toBeNull();
  });
});
