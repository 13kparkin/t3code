import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { build } from "vite-plus";

const mobileRoot = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const workspaceRoot = NodePath.resolve(mobileRoot, "../../..");
const previewStreamEntry = NodeURL.fileURLToPath(
  new URL("../src/browser/previewStream.browser.ts", import.meta.url),
);

const WATCH_TARGETS: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  ["apps/board/mobile/src/browser", ["previewStream.browser.ts"]],
  ["apps/board/src/browser", ["streamCap.ts"]],
  ["packages/client-runtime/src/preview", ["serverBrowserStream.ts"]],
];

export async function generatePreviewStreamScript(): Promise<void> {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      target: "es2022",
      minify: true,
      lib: {
        entry: previewStreamEntry,
        name: "BoardPreviewStream",
        formats: ["iife"],
      },
    },
  });
  const bundles = Array.isArray(result) ? result : [result];
  const chunk = bundles
    .flatMap((bundle) => ("output" in bundle ? bundle.output : []))
    .find((output) => output.type === "chunk");
  if (!chunk) throw new Error("Preview stream build did not emit a script.");
  const root = NodePath.join(mobileRoot, ".generated", "preview-stream");
  await NodeFSP.mkdir(root, { recursive: true });
  for (const [file, contents] of [
    ["index.js", `module.exports = ${JSON.stringify(chunk.code)};\n`],
    ["package.json", '{"main":"index.js"}\n'],
  ] as const) {
    const destination = NodePath.join(root, file);
    const previous = await NodeFSP.readFile(destination, "utf8").catch(() => null);
    if (previous !== contents) await NodeFSP.writeFile(destination, contents);
  }
}

export async function preparePreviewStream(): Promise<void> {
  await generatePreviewStreamScript();
  if (process.env.NODE_ENV === "production") return;
  let rebuild = Promise.resolve();
  for (const [directory, files] of WATCH_TARGETS) {
    NodeFS.watch(
      NodePath.join(workspaceRoot, directory),
      { persistent: false },
      (_event, filename) => {
        if (filename && !files.includes(String(filename))) return;
        rebuild = rebuild.then(generatePreviewStreamScript).catch((error: Error) => {
          console.error("Could not rebuild board preview stream script:", error);
        });
      },
    );
  }
}
