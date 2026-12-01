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
const INSTALLED = new Set([
  "C:\\Program Files\\Microsoft VS Code\\Code.exe",
  "C:\\Program Files\\Microsoft VS Code\\resources\\app\\out\\cli.js",
  "C:\\Program Files\\Microsoft VS Code Insiders\\Code - Insiders.exe",
  "C:\\Users\\op\\AppData\\Local\\Programs\\cursor\\Cursor.exe",
  "C:\\Users\\op\\AppData\\Local\\Programs\\cursor\\resources\\app\\out\\cli.js",
  "C:\\Users\\op\\AppData\\Local\\Programs\\Zed\\bin\\Zed.exe",
  "C:\\Program Files\\Zed\\bin\\Zed.exe",
]);
const isInstalled = (file: string) => INSTALLED.has(file);
const [VSCODE, CURSOR, ZED] = detectWindowsEditors(ENV, isInstalled);
const SERVICE: EngineState = { phase: "ready", origin: "http://127.0.0.1:3773", source: "service" };

describe("detectWindowsEditors", () => {
  it("Given installs across the roots, when detected, then each complete editor is found in the first root that holds it", () => {
    expect(
      detectWindowsEditors(ENV, isInstalled).map((editor) => [editor.install.id, editor.dir]),
    ).toEqual([
      ["vscode", "C:\\Program Files\\Microsoft VS Code"],
      ["cursor", "C:\\Users\\op\\AppData\\Local\\Programs\\cursor"],
      ["zed", "C:\\Users\\op\\AppData\\Local\\Programs\\Zed"],
    ]);
  });
});

describe("launchFor", () => {
  it("Given a project folder, when VS Code opens it, then it runs its CLI the way code.cmd does, through Remote-WSL in a new window", () => {
    expect(launchFor(VSCODE!, "Ubuntu", "/home/op/my proj", "/home/op/my proj")).toEqual({
      ok: true,
      launch: {
        command: "C:\\Program Files\\Microsoft VS Code\\Code.exe",
        args: [
          "C:\\Program Files\\Microsoft VS Code\\resources\\app\\out\\cli.js",
          "--new-window",
          "--folder-uri",
          "vscode-remote://wsl+Ubuntu/home/op/my%20proj",
        ],
        env: {
          AGENT_BOARD_TOKEN: undefined,
          ELECTRON_RUN_AS_NODE: "1",
          VSCODE_DEV: undefined,
          VSCODE_IPC_HOOK_CLI: undefined,
        },
      },
    });
  });

  it("Given a file with no extension, when Cursor opens it, then it opens as a file in the IDE window", () => {
    const plan = launchFor(CURSOR!, "Ubuntu", "/home/op/proj/Makefile#1", "/home/op/proj");
    expect(plan.ok && plan.launch.args).toEqual([
      "C:\\Users\\op\\AppData\\Local\\Programs\\cursor\\resources\\app\\out\\cli.js",
      "--classic",
      "--file-uri",
      "vscode-remote://wsl+Ubuntu/home/op/proj/Makefile%231",
    ]);
  });

  it.each([
    ["VS Code", VSCODE],
    ["Zed", ZED],
  ])(
    "Given %s, when planned, then the engine's bearer token is cleared from its environment",
    (_name, editor) => {
      const plan = launchFor(editor!, "Ubuntu", "/home/op/proj", "/home/op/proj");
      expect(plan.ok && plan.launch.env).toHaveProperty("AGENT_BOARD_TOKEN", undefined);
    },
  );

  it.each([
    ["a parent segment", "Ubuntu", "/home/op/proj/../.ssh/id", "That is not a WSL path."],
    ["a Windows path", "Ubuntu", "C:\\Users\\op\\a.ts", "That is not a WSL path."],
    ["a backslash parent", "Ubuntu", "/home/op/proj/..\\..\\x", "That is not a WSL path."],
    ["a newline", "Ubuntu", "/home/op/proj/a\n.ts", "That is not a WSL path."],
    ["a sibling folder", "Ubuntu", "/home/op/project2/a.ts", "That file is outside its project."],
    [
      "a distro with separators",
      "x\\..\\c$",
      "/home/op/proj",
      '"x\\..\\c$" is not a WSL distro name.',
    ],
  ])("Given %s, when planned, then it is refused", (_name, distro, path, reason) => {
    expect(launchFor(VSCODE!, distro, path, "/home/op/proj")).toEqual({ ok: false, reason });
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
  const setup = (
    state: EngineState,
    distro: () => Promise<string | null> = () => Promise.resolve("Ubuntu"),
  ) => {
    const launched: EditorLaunch[] = [];
    const editors = createWindowsEditors({
      platform: "win32",
      env: ENV,
      engineState: () => state,
      distro,
      exists: isInstalled,
      launch: (launch) => (launched.push(launch), Promise.resolve(null)),
    });
    return { editors, launched };
  };

  it("Given a WSL engine on this PC, when listed, then it offers the installed editors", () => {
    expect(setup(SERVICE).editors.list()).toEqual(["vscode", "cursor", "zed"]);
  });

  it("Given a remote engine, when listed or opened, then it offers nothing and launches nothing", async () => {
    const { editors, launched } = setup({
      phase: "ready",
      origin: "https://engine.example",
      source: "url",
    });
    expect(editors.list()).toEqual([]);
    expect(await editors.open("vscode", "/p", "/p")).toBe("That editor is not available here.");
    expect(launched).toEqual([]);
  });

  it("Given an editor that is not installed, when opened, then it is refused", async () => {
    const { editors, launched } = setup(SERVICE);
    expect(await editors.open("vscode-insiders", "/p", "/p")).toBe(
      "That editor is not available here.",
    );
    expect(launched).toEqual([]);
  });

  it("Given a WSL distro lookup that fails, when opened, then it is refused with a reason", async () => {
    const { editors, launched } = setup(SERVICE, () => Promise.reject(new Error("timed out")));
    expect(await editors.open("zed", "/p", "/p")).toBe(
      "WSL did not name the distro the engine runs in.",
    );
    expect(launched).toEqual([]);
  });

  it("Given a valid project path, when opened in Zed, then Zed starts on its wsl.localhost path", async () => {
    const { editors, launched } = setup(SERVICE);
    expect(await editors.open("zed", "/home/op/proj", "/home/op/proj")).toBeNull();
    expect(launched).toEqual([
      {
        command: "C:\\Users\\op\\AppData\\Local\\Programs\\Zed\\bin\\Zed.exe",
        args: ["\\\\wsl.localhost\\Ubuntu\\home\\op\\proj"],
        env: { AGENT_BOARD_TOKEN: undefined },
      },
    ]);
  });
});
