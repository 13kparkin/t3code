import { expect, it } from "vite-plus/test";

import { type BoardListing, watchArtifacts } from "./artifactSource";

it("shows the open ticket's files before the walk of a big store ends when the host cannot list", async () => {
  const board = ".agentboard/main";
  const tickets = Array.from({ length: 200 }, (_, at) => `T-${at}`);
  const file = `${board}/artifacts/T-199/run/proof.txt`;
  const directory = (path: string) => ({ path, kind: "directory" });
  const folders = new Map([
    [board, [directory(`${board}/artifacts`)]],
    [`${board}/artifacts`, tickets.map((key) => directory(`${board}/artifacts/${key}`))],
    [`${board}/artifacts/T-199`, [directory(`${board}/artifacts/T-199/run`)]],
    [`${board}/artifacts/T-199/run`, [{ path: file, kind: "file" }]],
  ]);
  const shown: BoardListing[] = [];
  const complete = Promise.withResolvers<void>();
  const leave = new AbortController();
  watchArtifacts({
    target: { workspaceRoot: "/p", folder: "main" },
    files: { list: async (_cwd, path) => folders.get(path) ?? null },
    listOnHost: async () => null,
    onScreen: () => ({ deep: ["artifacts/T-199", "review/T-199"], shallow: [] }),
    active: () => true,
    held: null,
    publish: (listing) => {
      shown.push(listing);
      if (listing.complete) complete.resolve();
    },
    signal: leave.signal,
  });
  await complete.promise;
  leave.abort();
  const first = shown.find((listing) => listing.index.byPath.has("artifacts/T-199/run/proof.txt"));
  expect(first?.complete).toBe(false);
});
