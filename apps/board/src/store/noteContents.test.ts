import { describe, expect, it } from "vite-plus/test";

import { type ArtifactContents, contentsOf, NOTE_CHARS, readNote } from "./artifacts";

const text = (contents: string, more: Partial<Extract<ArtifactContents, { kind: "text" }>> = {}) =>
  ({
    kind: "text",
    contents,
    byteLength: contents.length,
    truncated: false,
    outsideRoot: false,
    ...more,
  }) as const;

const reader = (result: ArtifactContents) => {
  const calls: Array<[string, string]> = [];
  return {
    calls,
    read: async (cwd: string, path: string) => {
      calls.push([cwd, path]);
      return result;
    },
  };
};

describe("reading a file note", () => {
  it("Given a symlink out of the board folder, when the note reads it, then it is refused and no text shows", async () => {
    const engine = reader(
      contentsOf({ contents: "secret", byteLength: 6, truncated: false, readOnly: true }),
    );
    expect(await readNote(engine.read, "/p/.agentboard/x", "artifacts/x.md")).toEqual({
      kind: "refused",
    });
  });

  it.each(["/etc/x.md", "~/x.md", "../x.md"])(
    "Given the path %s, when the note reads it, then it is refused with no read",
    async (path) => {
      const engine = reader(text("secret"));
      expect([await readNote(engine.read, "/p/.agentboard/x", path), engine.calls]).toEqual([
        { kind: "refused" },
        [],
      ]);
    },
  );

  it.each<[string, ArtifactContents, unknown]>([
    ["a file", text("# D"), { kind: "text", text: "# D", cut: false }],
    ["a missing file", { kind: "missing" }, { kind: "missing" }],
    ["a binary file", { kind: "binary" }, { kind: "unreadable", reason: "Not a text file." }],
    [
      "a file the engine cut",
      text("# D", { truncated: true }),
      { kind: "text", text: "# D", cut: true },
    ],
    [
      "a file past the character cap",
      text("x".repeat(NOTE_CHARS + 1)),
      { kind: "text", text: "x".repeat(NOTE_CHARS), cut: true },
    ],
  ])(
    "Given %s, when the note reads it, then it shows the right body",
    async (_name, result, want) => {
      const engine = reader(result);
      expect([await readNote(engine.read, "/p/.agentboard/x", "a.md"), engine.calls]).toEqual([
        want,
        [["/p/.agentboard/x", "a.md"]],
      ]);
    },
  );
});
