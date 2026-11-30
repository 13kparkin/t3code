import type { EditorId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { editorMenu } from "./editorChoice";

const ENGINE: ReadonlyArray<EditorId> = ["cursor", "vscode", "zed", "file-manager"];
const ids = (menu: ReturnType<typeof editorMenu>) => menu.map((editor) => editor.id);

describe("editorMenu", () => {
  it("Given a stored pick that is available, when the menu is ordered, then it is first and the rest keep the server's order", () => {
    expect(ids(editorMenu(ENGINE, [], "zed"))).toEqual(["zed", "cursor", "vscode", "file-manager"]);
  });

  it("Given a stored pick that is no longer available, when the menu is ordered, then the server's order is kept", () => {
    expect(ids(editorMenu(ENGINE, [], "webstorm"))).toEqual([
      "cursor",
      "vscode",
      "zed",
      "file-manager",
    ]);
  });

  it("Given no stored pick, when the menu is ordered, then the server's order is kept", () => {
    expect(ids(editorMenu(ENGINE, [], null))).toEqual(["cursor", "vscode", "zed", "file-manager"]);
  });

  it("Given no available editors, when the menu is ordered, then it is empty", () => {
    expect(editorMenu([], [], "zed")).toEqual([]);
  });

  it("Given a WSL engine with no editors and local VS Code and Zed, when the menu is ordered, then the app launches both", () => {
    expect(editorMenu([], ["vscode", "zed"], "zed")).toEqual([
      { id: "zed", via: "local" },
      { id: "vscode", via: "local" },
    ]);
  });

  it("Given an editor both offer, when the menu is ordered, then it is listed once and stays the engine's", () => {
    expect(editorMenu(["vscode"], ["vscode", "zed"], null)).toEqual([
      { id: "vscode", via: "engine" },
      { id: "zed", via: "local" },
    ]);
  });
});
