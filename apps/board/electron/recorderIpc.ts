import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  app,
  BrowserWindow,
  type DesktopCapturerSource,
  desktopCapturer,
  ipcMain,
  nativeImage,
  Notification,
  session as electronSession,
  shell,
  type WebFrameMain,
} from "electron";

import {
  CallId,
  RecordingFile,
  ScreenOff,
  ScreenTarget,
  TrackRange,
} from "../src/domain/recording";
import { createLocalStateFile } from "./localState";
import {
  createRecorder,
  decodeCallId,
  decodeRequest,
  type Helper,
  NUDGE_AFTER_S,
} from "./recorder";
import { createScreenCopies } from "./screenCopies";
import type { LinuxHost } from "./wslEngine";

const SWEEP_EVERY_MS = 60 * 60_000;
const HELPER = "agent-board-call-capture.exe";
const HELPER_TIMEOUT_MS = 10_000;

const decodeRecordingFile = Schema.decodeUnknownOption(RecordingFile);
const decodeTrackRange = Schema.decodeUnknownOption(TrackRange);
const decodeConsent = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ recordingConsent: Schema.Literal(true) })),
);
const decodeScreenConsent = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ recordingConsent: Schema.Literal(true), screenConsent: Schema.Literal(true) }),
  ),
);
const decodeScreenOff = Schema.decodeUnknownOption(ScreenOff);
const decodeScreenTarget = Schema.decodeUnknownOption(ScreenTarget);
const decodeCallOf = Schema.decodeUnknownOption(Schema.Struct({ callId: CallId }));
const decodeSecond = Schema.decodeUnknownOption(Schema.Finite);

/** `nativeImage.createFromBitmap` reads BGRA pixels. */
function icon(
  inside: (x: number, y: number) => boolean,
  [r, g, b]: readonly [number, number, number],
) {
  const size = 16;
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (inside(x + 0.5 - size / 2, y + 0.5 - size / 2)) {
        pixels.set([b, g, r, 255], (y * size + x) * 4);
      }
    }
  }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size });
}

function nodeHelper(exe: string): Helper {
  return {
    run: (args) =>
      new Promise((resolve) => {
        NodeChildProcess.execFile(
          exe,
          [...args],
          { windowsHide: true, timeout: HELPER_TIMEOUT_MS },
          (_error, stdout) => resolve(stdout),
        );
      }),
    spawn: (args, onLine, onClose) => {
      const child = NodeChildProcess.spawn(exe, [...args], {
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
      });
      child.stdin.on("error", () => undefined);
      child.on("error", () => undefined);
      NodeReadline.createInterface({ input: child.stdout }).on("line", onLine);
      child.on("close", () => void onClose());
      return { stop: () => child.stdin.write("stop\n"), end: () => child.stdin.end() };
    },
  };
}

export function registerRecorder(
  platform: NodeJS.Platform,
  engine: { readonly host: Pick<LinuxHost, "shell">; readonly url: string | undefined },
) {
  if (platform !== "win32") {
    ipcMain.handle("board:recorder-state", () => null);
    return { quit: () => undefined };
  }
  const userData = app.getPath("userData");
  const localState = createLocalStateFile(NodePath.join(userData, "local-state.json"));
  const exe = NodePath.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), HELPER);
  const recording = icon((x, y) => x * x + y * y <= 36, [229, 72, 77]);
  const stopIcon = icon((x, y) => Math.abs(x) <= 5 && Math.abs(y) <= 5, [248, 250, 252]);
  const windows = () => BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed());
  const notify = (title: string, body: string) => {
    if (!Notification.isSupported()) return;
    const notice = new Notification({ title, body });
    notice.on("click", () => windows()[0]?.show());
    notice.show();
  };
  const screenConsented = () => Option.isSome(decodeScreenConsent(localState.read()));
  const screenUnavailable =
    engine.url === undefined ? null : "Screen capture needs the engine in WSL on this PC.";
  const copies = createScreenCopies({
    file: NodePath.join(userData, "screen-copies.json"),
    host: engine.host,
    now: () => new Date(),
  });

  const recorder = createRecorder({
    root: NodePath.join(userData, "recordings"),
    helper: nodeHelper(exe),
    now: () => new Date(),
    consented: () => Option.isSome(decodeConsent(localState.read())),
    publish: (snapshot) => {
      const on = snapshot.state.status === "recording";
      const screen =
        snapshot.state.status === "recording" && snapshot.state.screen?.status === "on";
      for (const window of windows()) {
        window.webContents.send("board:recorder-state", snapshot);
        window.setOverlayIcon(
          on ? recording : null,
          on ? (screen ? "Recording a call and the screen" : "Recording a call") : "",
        );
        window.setThumbarButtons(
          on ? [{ tooltip: "Stop recording", icon: stopIcon, click: () => recorder.stop() }] : [],
        );
      }
    },
    nudge: (title) =>
      notify(
        "Is the call still on?",
        `${title} has had no call audio for ${NUDGE_AFTER_S / 60} minutes. Recording continues until you press Stop.`,
      ),
    screenConsented,
    screenUnavailable,
    screenCopies: copies.list,
    sample: (t) => {
      for (const window of windows()) window.webContents.send("board:screen-sample", t);
    },
    notice: (body) => notify("Screen capture stopped", body),
  });

  let sources: ReadonlyArray<DesktopCapturerSource> = [];
  let armed: { readonly source: DesktopCapturerSource; readonly frame: WebFrameMain } | null = null;
  ipcMain.handle("board:screen-sources", async () => {
    if (screenUnavailable !== null || !screenConsented()) return [];
    const own = new Set(windows().map((window) => window.getMediaSourceId()));
    sources = (
      await desktopCapturer.getSources({
        types: ["screen", "window"],
        thumbnailSize: { width: 320, height: 180 },
      })
    ).filter((source) => !own.has(source.id));
    return sources.map((source) => ({
      id: source.id,
      kind: source.id.startsWith("screen:") ? "screen" : "window",
      name: source.name,
      thumbnail: source.thumbnail.toDataURL(),
    }));
  });
  ipcMain.handle("board:screen-pick", (event, id) => {
    const source = sources.find((listed) => listed.id === id);
    if (source === undefined || event.senderFrame === null) return false;
    if (screenUnavailable !== null || !screenConsented()) return false;
    armed = { source, frame: event.senderFrame };
    return true;
  });
  // Grants one picked source, once, to the frame that picked it. Every other request is denied.
  electronSession.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const grant = armed;
    armed = null;
    if (
      grant === null ||
      request.frame?.processId !== grant.frame.processId ||
      request.frame.routingId !== grant.frame.routingId
    ) {
      return callback(null);
    }
    recorder.screenGranted(grant.source.name);
    callback({ video: { id: grant.source.id, name: grant.source.name } });
  });
  ipcMain.on("board:screen-shot", (_event, t, bytes) => {
    const second = Option.getOrUndefined(decodeSecond(t));
    if (second !== undefined && bytes instanceof Uint8Array) recorder.screenShot(second, bytes);
  });
  ipcMain.on("board:screen-off", (_event, reason) =>
    Option.map(decodeScreenOff(reason), recorder.screenOff),
  );
  ipcMain.on("board:screen-on", () => recorder.screenOn());
  ipcMain.handle("board:screen-place", async (_event, target) => {
    // An audio-only call places nothing, so its transcript never waits on the target's checks.
    const call = Option.getOrUndefined(decodeCallOf(target));
    if (call === undefined || !copies.hasShots(recorder.screenTakes(call.callId))) return [];
    const valid = Option.getOrUndefined(decodeScreenTarget(target));
    if (valid === undefined) throw new Error("The board folder for the screenshots is not valid.");
    return copies.place(valid, recorder.screenTakes).finally(recorder.refresh);
  });
  // Publishes only when a copy went, so a snapshot never asks to settle the same copy again.
  const settle = async (callIds: ReadonlyArray<string>) => {
    if (await copies.settle(callIds)) recorder.refresh();
  };
  ipcMain.on("board:screen-settle", (_event, callId) =>
    Option.map(decodeCallId(callId), (valid) => void settle([valid])),
  );
  ipcMain.handle("board:screen-delete", (_event, callId) =>
    Option.match(decodeCallId(callId), {
      onNone: () => false,
      onSome: (valid) => copies.remove(valid).finally(() => recorder.refresh()),
    }),
  );

  ipcMain.handle("board:recorder-state", () => recorder.snapshot());
  ipcMain.on("board:recorder-start", (_event, request) =>
    Option.map(decodeRequest(request), (valid) => void recorder.start(valid)),
  );
  ipcMain.on("board:recorder-stop", () => recorder.stop());
  // With no app for the file type, openPath resolves to an error, so the folder opens instead.
  ipcMain.handle("board:recording-open", async (_event, file) => {
    const path = Option.match(decodeRecordingFile(file), {
      onNone: () => null,
      onSome: recorder.fileOf,
    });
    if (path === null) return "missing";
    if ((await shell.openPath(path)) === "") return "opened";
    shell.showItemInFolder(path);
    return "folder";
  });
  ipcMain.handle("board:recording-read", (_event, range) =>
    Option.match(decodeTrackRange(range), { onNone: () => null, onSome: recorder.readTrack }),
  );
  ipcMain.handle("board:recorder-delete", (_event, callId) =>
    Option.match(decodeCallId(callId), { onNone: () => false, onSome: recorder.remove }),
  );

  const sweep = () => {
    recorder.sweep();
    void settle(copies.list());
  };
  void recorder.recover().finally(sweep);
  setInterval(sweep, SWEEP_EVERY_MS);
  return { quit: recorder.quit };
}
