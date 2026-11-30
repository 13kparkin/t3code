import { describe, expect, it } from "vite-plus/test";

import type { EngineState } from "../src/connection/engineState";
import {
  createWindowsEditors,
  detectWindowsEditors,
  type EditorLaunch,
  isLocalWslEngine,
  launchFor,
} from "./windowsEditors";

const ENV = {
  LOCALAPPDATA: "C:\\Users\\op\\AppData\\Local",
  ProgramFiles: "C:\\Program Files",
  "ProgramFiles(x86)": "C:\\Program Files (x86)",
};
// The operator's PC: VS Code machine-wide, Zed per user.
const OPERATOR_FILES = new Set([
  "C:\\Program Files\\Microsoft VS Code\\Code.exe",
  "C:\\Program Files\\Microsoft VS Code\\resources\\app\\out\\cli.js",
  "C:\\Users\\op\\AppData\\Local\\Programs\\Zed\\bin\\Zed.exe",
]);
const onOperatorPc = (file: string) => OPERATOR_FILES.has(file);
const [VSCODE, ZED] = detectWindowsEditors(ENV, onOperatorPc);
const SERVICE: EngineState = { phase: "ready", origin: "http://127.0.0.1:3773", source: "service" };

describe("detectWindowsEditors", () => {
  it("Given VS Code in Program Files and Zed in the user's Programs, when detected, then both are found where they live", () => {
    expect(detectWindowsEditors(ENV, onOperatorPc)).toEqual([
      {
        install: expect.objectContaining({ id: "vscode" }),
        dir: "C:\\Program Files\\Microsoft VS Code",
      },
      {
        install: expect.objectContaining({ id: "zed" }),
        dir: "C:\\Users\\op\\AppData\\Local\\Programs\\Zed",
      },
    ]);
  });

  it("Given a VS Code folder without its cli.js, when detected, then it is not offered", () => {
    const exists = (file: string) => file === "C:\\Program Files\\Microsoft VS Code\\Code.exe";
    expect(detectWindowsEditors(ENV, exists)).toEqual([]);
  });

  it("Given no install roots in the environment, when detected, then nothing is found", () => {
    expect(detectWindowsEditors({}, () => true)).toEqual([]);
  });
});

describe("launchFor", () => {
  it.each([
    {
      name: "VS Code opens a project folder through Remote-WSL in a new window",
      editor: VSCODE,
      path: "/home/op/my proj",
      root: "/home/op/my proj",
      args: [
        "C:\\Program Files\\Microsoft VS Code\\resources\\app\\out\\cli.js",
        "--new-window",
        "--folder-uri",
        "vscode-remote://wsl+Ubuntu/home/op/my%20proj",
      ],
    },
    {
      name: "VS Code opens a file inside it as a file, even with no extension",
      editor: VSCODE,
      path: "/home/op/proj/Makefile#1",
      root: "/home/op/proj",
      args: [
        "C:\\Program Files\\Microsoft VS Code\\resources\\app\\out\\cli.js",
        "--file-uri",
        "vscode-remote://wsl+Ubuntu/home/op/proj/Makefile%231",
      ],
    },
    {
      name: "Zed opens the wsl.localhost path",
      editor: ZED,
      path: "/home/op/proj-T-1",
      root: "/home/op/proj-T-1",
      args: ["\\\\wsl.localhost\\Ubuntu\\home\\op\\proj-T-1"],
    },
  ])("$name", ({ editor, path, root, args }) => {
    const plan = launchFor(editor!, "Ubuntu", path, root);
    expect(plan.ok && [plan.launch.command.split("\\").pop(), plan.launch.args]).toEqual([
      editor === VSCODE ? "Code.exe" : "Zed.exe",
      args,
    ]);
  });

  it("Given VS Code, when it launches, then it runs as its CLI the way code.cmd does", () => {
    const plan = launchFor(VSCODE!, "Ubuntu", "/p", "/p");
    expect(plan.ok && plan.launch.env).toEqual({
      ELECTRON_RUN_AS_NODE: "1",
      VSCODE_DEV: undefined,
    });
  });

  it.each([
    ["a relative path", "proj/a.ts", "/home/op/proj", "That is not a WSL path."],
    ["a parent segment", "/home/op/proj/../.ssh/id", "/home/op/proj", "That is not a WSL path."],
    ["a Windows path", "C:\\Users\\op\\a.ts", "C:\\Users\\op", "That is not a WSL path."],
    ["a newline", "/home/op/proj/a\n.ts", "/home/op/proj", "That is not a WSL path."],
    [
      "a sibling folder",
      "/home/op/project2/a.ts",
      "/home/op/proj",
      "That file is outside its project.",
    ],
  ])("Given %s, when planned, then it is refused", (_name, path, root, reason) => {
    expect(launchFor(ZED!, "Ubuntu", path, root)).toEqual({ ok: false, reason });
  });

  it("Given a distro name with a path separator, when planned, then it is refused", () => {
    expect(launchFor(ZED!, "x\\..\\c$", "/p", "/p")).toEqual({
      ok: false,
      reason: '"x\\..\\c$" is not a WSL distro name.',
    });
  });
});

describe("isLocalWslEngine", () => {
  it.each<[string, NodeJS.Platform, EngineState, boolean]>([
    ["the app's WSL service on Windows", "win32", SERVICE, true],
    [
      "a loopback engine URL on Windows",
      "win32",
      { phase: "ready", origin: "http://127.0.0.1:16302", source: "url" },
      true,
    ],
    [
      "a remote engine URL",
      "win32",
      { phase: "ready", origin: "http://192.168.1.20:3773", source: "url" },
      false,
    ],
    ["the Linux desktop app", "linux", SERVICE, false],
    ["an engine still starting", "win32", { phase: "starting" }, false],
  ])("Given %s, then it is %s", (_name, platform, state, expected) => {
    expect(isLocalWslEngine(platform, state)).toBe(expected);
  });
});

describe("createWindowsEditors", () => {
  const setup = (state: EngineState) => {
    const checked: string[] = [];
    const launched: EditorLaunch[] = [];
    const editors = createWindowsEditors({
      platform: "win32",
      env: ENV,
      engineState: () => state,
      distro: () => Promise.resolve("Ubuntu"),
      exists: (file) => (checked.push(file), onOperatorPc(file)),
      launch: (launch) => (launched.push(launch), Promise.resolve(null)),
    });
    return { editors, checked, launched };
  };

  it("Given a WSL engine on this PC, when listed twice, then it scans the disk once", () => {
    const { editors, checked } = setup(SERVICE);
    expect(editors.list()).toEqual(["vscode", "zed"]);
    const scans = checked.length;
    expect(editors.list()).toEqual(["vscode", "zed"]);
    expect(checked.length).toBe(scans);
  });

  it("Given a remote engine, when listed or opened, then it offers nothing and launches nothing", async () => {
    const { editors, checked, launched } = setup({
      phase: "ready",
      origin: "https://engine.example",
      source: "url",
    });
    expect(editors.list()).toEqual([]);
    expect(await editors.open("vscode", "/p", "/p")).toBe("That editor is not available here.");
    expect([checked, launched]).toEqual([[], []]);
  });

  it("Given an editor that is not installed, when opened, then it is refused", async () => {
    const { editors, launched } = setup(SERVICE);
    expect(await editors.open("cursor", "/p", "/p")).toBe("That editor is not available here.");
    expect(launched).toEqual([]);
  });

  it("Given a valid project path, when opened in Zed, then Zed starts on its wsl.localhost path", async () => {
    const { editors, launched } = setup(SERVICE);
    expect(await editors.open("zed", "/home/op/proj", "/home/op/proj")).toBeNull();
    expect(launched.map((launch) => launch.args)).toEqual([
      ["\\\\wsl.localhost\\Ubuntu\\home\\op\\proj"],
    ]);
  });
});
