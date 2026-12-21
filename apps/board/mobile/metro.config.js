const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { getDefaultConfig } = require("expo/metro-config");

/** @type {import("expo/metro-config").MetroConfig} */
const config = getDefaultConfig(__dirname);
const workspaceRoot = path.resolve(__dirname, "../../..");
const escapedWorkspaceRoot = workspaceRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const generatedPreviewStreamRoot = path.join(__dirname, ".generated", "preview-stream");

config.watchFolders = [...new Set([...(config.watchFolders ?? []), workspaceRoot])];
config.resolver = {
  ...config.resolver,
  blockList: [
    ...(Array.isArray(config.resolver?.blockList)
      ? config.resolver.blockList
      : config.resolver?.blockList
        ? [config.resolver.blockList]
        : []),
    new RegExp(`${escapedWorkspaceRoot}[/\\\\]\\.t3[/\\\\].*`),
  ],
  extraNodeModules: {
    ...config.resolver?.extraNodeModules,
    "@agent-board/mobile-preview-stream": generatedPreviewStreamRoot,
  },
};

async function loadPreviewStream() {
  const { preparePreviewStream } = await import(
    pathToFileURL(path.join(__dirname, "scripts", "generate-preview-stream.mts")).href
  );
  await preparePreviewStream();
  return config;
}

module.exports = loadPreviewStream();
