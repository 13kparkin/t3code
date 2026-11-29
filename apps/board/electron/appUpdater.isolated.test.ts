import { describe, expect, it, vi } from "vite-plus/test";

import type { AppUpdateState } from "../src/connection/engineState";

import { registerAppUpdater } from "./appUpdater";

type Handler = () => AppUpdateState | Promise<void> | void;
const ipc = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  settled: new Array<(state: AppUpdateState) => void>(),
}));

vi.mock("electron", () => ({
  app: { isPackaged: true, getVersion: () => "0.2.1" },
  BrowserWindow: {
    getAllWindows: () => [
      {
        webContents: {
          send: (_channel: string, state: AppUpdateState) => {
            if (!("checking" in state)) ipc.settled.shift()?.(state);
          },
        },
      },
    ],
  },
  ipcMain: {
    handle: (channel: string, handler: Handler) => void ipc.handlers.set(channel, handler),
    on: (channel: string, handler: Handler) => void ipc.handlers.set(channel, handler),
  },
}));
vi.mock("electron-updater", () => ({
  autoUpdater: {
    setFeedURL: () => undefined,
    checkForUpdates: () => Promise.resolve({ isUpdateAvailable: true }),
    on: () => undefined,
  },
}));

function launch() {
  vi.useFakeTimers();
  const published = [{ tag_name: "board-v0.2.1", draft: false, prerelease: false }];
  let fetches = 0;
  vi.stubGlobal("fetch", () => {
    fetches += 1;
    return Promise.resolve({ ok: true, json: () => Promise.resolve([...published]) });
  });
  registerAppUpdater();
  return {
    publish: (tag_name: string) =>
      void published.push({ tag_name, draft: false, prerelease: false }),
    fetches: () => fetches,
    state: () => {
      const state = ipc.handlers.get("board:app-update-state")?.();
      if (state === undefined || state instanceof Promise) throw new Error("no state channel");
      return state;
    },
    /** Sends Check now the way the page does, and resolves with the state main settles on. */
    checkNow: () => {
      const check = ipc.handlers.get("board:app-update-check");
      if (check === undefined) throw new Error("no board:app-update-check channel");
      const settled = new Promise<AppUpdateState>((resolve) => void ipc.settled.push(resolve));
      void check();
      return settled;
    },
    [Symbol.dispose]: () => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    },
  };
}

describe("when the packaged app checks for its update", () => {
  it("Given a release published after the first check, when 30 minutes pass, then it is offered", async () => {
    using app = launch();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(app.state()).toEqual({ current: "0.2.1", status: "current" });
    app.publish("board-v0.3.0");
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    expect(app.fetches()).toBe(2);
    expect(app.state()).toEqual({ current: "0.2.1", status: "available", version: "0.3.0" });
  });

  it("Given a release published after the first check, when Check now is asked, then it is offered at once", async () => {
    using app = launch();
    await vi.advanceTimersByTimeAsync(15_000);
    app.publish("board-v0.3.0");
    expect(await app.checkNow()).toEqual({
      current: "0.2.1",
      status: "available",
      version: "0.3.0",
    });
    expect(app.fetches()).toBe(2);
  });
});
