import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { RecorderSnapshot } from "../src/connection/engineState";
import { createRecorder, type Helper } from "./recorder";

/** A recorder over a temp folder and a scripted helper, shared by the recorder's test files. */
const folders: string[] = [];
/** Removes every folder `setup` made. Each test file calls it after each test. */
export const removeFolders = () => {
  for (const folder of folders.splice(0)) NodeFS.rmSync(folder, { recursive: true, force: true });
};

export const CHROME_LIST = JSON.stringify({
  protocol: 1,
  build: 22631,
  supported: true,
  processes: [
    { exe: "chrome.exe", pid: 1200, title: "Design sync - Google Meet" },
    { exe: "Signal.exe", pid: 1500, title: "Private chat with Sam" },
  ],
});

export const REQUEST = {
  callId: "call-1",
  boardId: "board-1",
  title: "Design sync",
  app: "chrome",
} as const;
export const STARTED_AT = "2026-11-25T10:00:00.000Z";

type HelperLine = Readonly<Record<string, string | number | null>>;

interface FakeChild {
  readonly args: ReadonlyArray<string>;
  readonly sent: Array<"stop" | "end">;
  readonly print: (event: HelperLine) => void;
  readonly close: () => Promise<void>;
}

export function setup(
  options: {
    list?: string;
    repaired?: ReadonlyArray<string>;
    consented?: boolean;
    screenConsented?: boolean;
  } = {},
) {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "board-recorder-"));
  folders.push(root);
  const runs: Array<ReadonlyArray<string>> = [];
  const children: FakeChild[] = [];
  const published: RecorderSnapshot[] = [];
  const nudges: string[] = [];
  const samples: number[] = [];
  const notices: string[] = [];
  const repaired = [...(options.repaired ?? [])];
  let clock = Date.parse(STARTED_AT);
  const helper: Helper = {
    run: async (args) => {
      runs.push(args);
      if (args[0] === "list") return options.list ?? CHROME_LIST;
      return repaired.shift() ?? `{"event":"repaired","seconds":0}`;
    },
    spawn: (args, onLine, onClose) => {
      const child: FakeChild = {
        args,
        sent: [],
        print: (event) => onLine(JSON.stringify(event)),
        close: onClose,
      };
      children.push(child);
      return { stop: () => child.sent.push("stop"), end: () => child.sent.push("end") };
    },
  };
  const recorder = createRecorder({
    root,
    helper,
    now: () => new Date(clock),
    consented: () => options.consented ?? true,
    publish: (snapshot) => published.push(snapshot),
    nudge: (title) => nudges.push(title),
    screenConsented: () => options.screenConsented ?? true,
    screenUnavailable: null,
    screenCopies: () => [],
    sample: (t) => samples.push(t),
    notice: (body) => notices.push(body),
  });
  return {
    root,
    runs,
    children,
    nudges,
    samples,
    notices,
    recorder,
    statuses: () => published.map(({ state }) => state.status),
    lastState: () => published.at(-1)?.state,
    advance: (ms: number) => {
      clock += ms;
    },
    file: (...parts: string[]) =>
      JSON.parse(NodeFS.readFileSync(NodePath.join(root, ...parts), "utf8")),
  };
}

export const started = { event: "started", protocol: 1, sampleRate: 16000, exe: "chrome.exe" };

export async function startRecording(rig: ReturnType<typeof setup>) {
  await rig.recorder.start(REQUEST);
  const child = rig.children.at(-1);
  if (child === undefined) throw new Error("the helper did not start");
  child.print(started);
  return child;
}
