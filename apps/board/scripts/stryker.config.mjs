// The board's quality.md runs this with `--mutate` set to the changed functions. The sandbox copy breaks
// the relative tsconfig `extends`, so mutants run in place and the runner refuses a tree left dirty.
const { QUALITY_OUT, QUALITY_STATE } = process.env;

export default {
  testRunner: "vitest",
  // pnpm keeps the runner out of core's reach, so it loads by path.
  plugins: [
    new URL("../node_modules/@stryker-mutator/vitest-runner/dist/src/index.js", import.meta.url)
      .pathname,
  ],
  vitest: { configFile: "vite.config.ts", related: true },
  inPlace: true,
  reporters: ["json", "clear-text"],
  jsonReporter: { fileName: `${QUALITY_OUT ?? "reports"}/mutation.json` },
  incremental: QUALITY_STATE !== undefined,
  incrementalFile: `${QUALITY_STATE ?? "reports"}/stryker-incremental.json`,
  concurrency: 2,
};
