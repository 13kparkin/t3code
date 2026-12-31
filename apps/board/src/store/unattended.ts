import { parseBoardForLoad } from "../domain/board";

/** Files for a write the user did not ask for: a `board.json` that loads with a warning is not saved over. */
export const unattended = <
  Files extends {
    readonly read: (cwd: string, path: string) => Promise<string | null>;
    readonly write: (cwd: string, path: string, contents: string) => Promise<void>;
  },
>(
  files: Files,
): Files => ({
  ...files,
  write: async (cwd: string, path: string, contents: string) => {
    const loaded = parseBoardForLoad((await files.read(cwd, path)) ?? "");
    if (!loaded.ok || !loaded.warnings?.length) await files.write(cwd, path, contents);
  },
});
