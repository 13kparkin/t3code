import { describe, expect, it, vi } from "vite-plus/test";

import type { AppUpdateState } from "../src/connection/engineState";

import { registerAppUpdater } from "./appUpdater";

type Handler = () => AppUpdateState | Promise<void> | void;
const ipc = {
  handlers: new Map<string, Handler>(),
  settled: new Array<(state: AppUpdateState) => void>(),
  published: new Array<AppUpdateState>(),
  release: { fed: "" },
  installs: 0,
};

const host = {
  app: { isPackaged: true, getVersion: () => "0.2.1" },
  BrowserWindow: {
    getAllWindows: () => [
      {
        webContents: {
          send: (_channel: string, state: AppUpdateState) => {
            ipc.published.push(state);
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
  autoUpdater: {
    setFeedURL: ({ url }: { url: string }) =>
      void (ipc.release.fed = url.split("board-v")[1] ?? ""),
    checkForUpdates: () =>
      Promise.resolve({
        isUpdateAvailable: true,
        updateInfo: { version: ipc.release.fed },
      }),
    on: () => undefined,
    downloadUpdate: () => Promise.resolve([]),
    quitAndInstall: () => void (ipc.installs += 1),
  },
};

function launch() {
  ipc.handlers.clear();
  ipc.settled.length = 0;
  ipc.published.length = 0;
  ipc.release = { fed: "" };
  ipc.installs = 0;
  vi.useFakeTimers();
  const published = [{ tag_name: "board-v0.2.1", draft: false, prerelease: false }];
  let fetches = 0;
  vi.stubGlobal("fetch", () => {
    fetches += 1;
    return Promise.resolve({ ok: true, json: () => Promise.resolve([...published]) });
  });
  // SAFETY: the stand-in has the members registerAppUpdater calls.
  registerAppUpdater(() => undefined, host as never);
  return {
    publish: (tag_name: string) =>
      void published.push({ tag_name, draft: false, prerelease: false }),
    fetches: () => fetches,
    published: () => ipc.published,
    installs: () => ipc.installs,
    send: (channel: string) => {
      const handler = ipc.handlers.get(channel);
      if (handler === undefined) throw new Error(`no ${channel} channel`);
      void handler();
    },
    state: () => {
      const state = ipc.handlers.get("board:app-update-state")?.();
      if (state === undefined || state instanceof Promise) throw new Error("no state channel");
      return state;
    },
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
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000 - 15_000 - 1);
    expect(app.fetches()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(app.fetches()).toBe(2);
    expect(app.state()).toEqual({ current: "0.2.1", status: "available", version: "0.3.0" });
  });

  it("Given a release published after the first check, when Check now is asked, then it is offered at once", async () => {
    using app = launch();
    await vi.advanceTimersByTimeAsync(15_000);
    app.publish("board-v0.3.0");
    const before = app.published().length;
    expect(await app.checkNow()).toEqual({
      current: "0.2.1",
      status: "available",
      version: "0.3.0",
    });
    expect(app.fetches()).toBe(2);
    expect(app.published().slice(before)).toEqual([
      { current: "0.2.1", status: "current", checking: true },
      { current: "0.2.1", status: "available", version: "0.3.0" },
    ]);
  });

  it("Given an offered update, when Restart is sent before and after its download, then only the downloaded one installs", async () => {
    using app = launch();
    app.publish("board-v0.3.0");
    await vi.advanceTimersByTimeAsync(15_000);
    app.send("board:app-update-restart");
    expect(app.installs()).toBe(0);
    app.send("board:app-update-download");
    await vi.advanceTimersByTimeAsync(0);
    expect(app.state()).toEqual({ current: "0.2.1", status: "downloaded", version: "0.3.0" });
    app.send("board:app-update-restart");
    expect(app.installs()).toBe(1);
  });
});
