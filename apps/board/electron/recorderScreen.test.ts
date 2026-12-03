import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { removeFolders, REQUEST, setup, started, startRecording } from "./recorderRig";

afterEach(removeFolders);

const webp = (bytes = 64) => {
  const file = new Uint8Array(bytes);
  file.set(new TextEncoder().encode("RIFF"), 0);
  file.set(new TextEncoder().encode("WEBP"), 8);
  return file;
};
const screensOf = (rig: ReturnType<typeof setup>) => {
  try {
    return NodeFS.readdirSync(NodePath.join(rig.root, "call-1", "1", "screens")).toSorted();
  } catch {
    return [];
  }
};

async function startScreenRecording(rig: ReturnType<typeof setup>) {
  rig.recorder.screenGranted("Slides - Chrome");
  await rig.recorder.start({ ...REQUEST, screen: true });
  const child = rig.children.at(-1);
  if (child === undefined) throw new Error("the helper did not start");
  child.print(started);
  return child;
}

const level = (t: number) => ({ event: "level", t, them: -30 });

describe("screen capture beside the audio", () => {
  it("Given Audio only, then no screenshot is asked for and no screens folder is written", async () => {
    const rig = setup();
    const child = await startRecording(rig);
    for (let t = 1; t <= 6; t += 1) child.print(level(t));
    expect(rig.samples).toEqual([]);
    expect(screensOf(rig)).toEqual([]);
    expect(rig.lastState()).toMatchObject({ status: "recording", screen: null });
  });

  it("Given screen without its consent or without a picked source, then nothing records and the card says why", async () => {
    const noConsent = setup({ screenConsented: false });
    noConsent.recorder.screenGranted("Slides - Chrome");
    await noConsent.recorder.start({ ...REQUEST, screen: true });
    expect(noConsent.children).toEqual([]);
    expect(noConsent.lastState()).toEqual({
      status: "idle",
      failed: { callId: "call-1", message: "Accept the screen notice to record the screen." },
    });

    const unpicked = setup();
    await unpicked.recorder.start({ ...REQUEST, screen: true });
    expect(unpicked.children).toEqual([]);
    expect(unpicked.lastState()).toEqual({
      status: "idle",
      failed: { callId: "call-1", message: "Pick a window or screen to record." },
    });
  });

  it("Given a screen recording, then main asks for a screenshot every 2 s of audio and names each by its second", async () => {
    const rig = setup();
    const child = await startScreenRecording(rig);
    expect(rig.lastState()).toMatchObject({
      screen: { name: "Slides - Chrome", status: "on", shots: 0 },
    });
    for (let t = 1; t <= 6; t += 1) child.print(level(t));
    expect(rig.samples).toEqual([1, 3, 5]);

    expect(rig.recorder.screenShot(5, webp())).toBe(true);
    expect(screensOf(rig)).toEqual(["00005.webp"]);
    expect(rig.lastState()).toMatchObject({ screen: { shots: 1 } });
  });

  it("Given a screenshot nobody asked for, or one too big, or not WebP, then nothing is written", async () => {
    const rig = setup();
    const child = await startScreenRecording(rig);
    child.print(level(1));
    expect(rig.recorder.screenShot(3, webp())).toBe(false);
    expect(rig.recorder.screenShot(1, webp(1024 * 1024 + 1))).toBe(false);
    expect(rig.recorder.screenShot(1, new Uint8Array(64))).toBe(false);
    expect(screensOf(rig)).toEqual([]);
  });

  it("Given 600 screenshots in a take, then main asks for no more and the bar says the limit is reached", async () => {
    const rig = setup();
    const child = await startScreenRecording(rig);
    for (let shot = 0; shot < 600; shot += 1) {
      const t = 1 + shot * 2;
      child.print(level(t));
      rig.recorder.screenShot(t, webp());
    }
    expect(rig.lastState()).toMatchObject({ screen: { status: "full", shots: 600 } });
    child.print(level(1201));
    child.print(level(1203));
    expect(rig.samples).toHaveLength(600);
    expect(child.sent).toEqual([]);
  });

  it("Given the picked window closes, then audio keeps recording, a notice shows, and Pick again resumes", async () => {
    const rig = setup();
    const child = await startScreenRecording(rig);
    child.print(level(1));
    rig.recorder.screenOff("closed");
    expect(rig.lastState()).toMatchObject({ status: "recording", screen: { status: "closed" } });
    expect(rig.notices).toHaveLength(1);
    expect(child.sent).toEqual([]);
    child.print(level(3));
    expect(rig.samples).toEqual([1]);

    rig.recorder.screenGranted("Notes - Word");
    rig.recorder.screenOn();
    child.print(level(5));
    expect(rig.lastState()).toMatchObject({ screen: { name: "Notes - Word", status: "on" } });
    expect(rig.samples).toEqual([1, 5]);
  });

  it("Given a take with screenshots, when its audio is deleted, then its screenshots go with it", async () => {
    const rig = setup();
    const child = await startScreenRecording(rig);
    child.print(level(1));
    rig.recorder.screenShot(1, webp());
    child.print({ event: "stopped", reason: "stopped", seconds: 2 });
    await child.close();
    expect(screensOf(rig)).toEqual(["00001.webp"]);
    expect(rig.recorder.remove("call-1")).toBe(true);
    expect(NodeFS.existsSync(NodePath.join(rig.root, "call-1"))).toBe(false);
  });
});
