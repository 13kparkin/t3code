import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Option from "effect/Option";
import { describe, expect, it, vi } from "vite-plus/test";

import { decodeListingRequest, listArtifactPaths } from "./artifactListing";
import { createLinuxHost, nodeProcessRunner } from "./wslEngine";

const host = createLinuxHost({ platform: "linux", distro: null, runner: nodeProcessRunner });

function boardIn(folder: string) {
  // The quote proves the script never reads a path as shell code.
  const root = NodePath.join(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "listing-")),
    "it's",
  );
  const board = NodePath.join(root, ".agentboard", folder);
  const write = (path: string) => {
    const file = NodePath.join(board, path);
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    NodeFS.writeFileSync(file, "");
  };
  return {
    root,
    board,
    write,
    [Symbol.dispose]: () => NodeFS.rmSync(NodePath.dirname(root), { recursive: true, force: true }),
  };
}

describe("listArtifactPaths", () => {
  it("Given a board, when it is listed twice, then it lists what the engine would and then says nothing changed", async () => {
    using tree = boardIn("main");
    tree.write("plan.md");
    tree.write("artifacts/T-1/a b.png");
    tree.write("artifacts/T-1/.screens/hidden.png");
    tree.write("review/T-1/round-1.md");
    tree.write("roles/task.md");
    NodeFS.mkdirSync(NodePath.join(tree.root, "elsewhere"));
    NodeFS.writeFileSync(NodePath.join(tree.root, "elsewhere", "linked.txt"), "");
    NodeFS.symlinkSync(
      NodePath.join(tree.root, "elsewhere"),
      NodePath.join(tree.board, "artifacts", "link"),
    );
    const request = { root: tree.root, folder: "main", token: null };

    const first = await listArtifactPaths(host, undefined, request);
    expect(first?.paths?.trim().split("\n")).toEqual([
      "artifacts/T-1/a b.png",
      "artifacts/link/linked.txt",
      "plan.md",
      "review/T-1/round-1.md",
    ]);

    const token = first?.token ?? "";
    expect(await listArtifactPaths(host, undefined, { ...request, token })).toEqual({
      token,
      paths: null,
    });
    tree.write("inbox/new.md");
    const changed = await listArtifactPaths(host, undefined, { ...request, token });
    expect(changed?.paths).toContain("inbox/new.md\n");
  });

  it("Given a board folder that is not there, when it is listed, then the answer is not an empty board", async () => {
    using tree = boardIn("main");
    expect(
      await listArtifactPaths(host, undefined, { root: tree.root, folder: "main", token: null }),
    ).toBeNull();
  });

  it("Given a listing over the size limit, when it is listed, then the engine has to list it", async () => {
    using tree = boardIn("main");
    tree.write("plan.md");
    const request = { root: tree.root, folder: "main", token: null };
    const limit = "plan.md".length;
    expect((await listArtifactPaths(host, undefined, request, limit))?.paths).toBe("plan.md\n");
    expect(await listArtifactPaths(host, undefined, request, limit - 1)).toBeNull();
  });

  it("Given an engine named by URL, when a board is listed, then no script runs", async () => {
    const shell = vi.fn();
    const request = { root: "/p", folder: "main", token: null };
    expect(await listArtifactPaths({ shell }, "http://remote", request)).toBeNull();
    expect(shell).not.toHaveBeenCalled();
  });
});

describe("decodeListingRequest", () => {
  const valid = { root: "/p/it's", folder: "_project", token: null };

  it.each([
    ["a folder that climbs out", { folder: ".." }],
    ["a folder with a slash", { folder: "a/b" }],
    ["a folder with a newline", { folder: "a\nb" }],
    ["a relative root", { root: "p" }],
    ["a root that climbs out", { root: "/p/../q" }],
    ["a root with a newline", { root: "/p\nq" }],
    ["a token that is not a hash", { token: "x" }],
  ])("Given %s, when it is checked, then it is refused", (_name, bad) => {
    expect(Option.isSome(decodeListingRequest(valid))).toBe(true);
    expect(Option.isNone(decodeListingRequest({ ...valid, ...bad }))).toBe(true);
  });
});
