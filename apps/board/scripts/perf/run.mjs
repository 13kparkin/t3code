// Measures the board on a synthetic store, against an isolated engine and a headless browser.
// node apps/board/scripts/perf/run.mjs run [checkout] [--source host|engine]
// node apps/board/scripts/perf/run.mjs ab <checkoutA> <checkoutB> [--rounds 2] [--source host|engine]
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import { artifactPaths, cloudRuns, FIXTURE, tickets, writeFixture } from "./fixture.mjs";

const REPO = NodePath.resolve(import.meta.dirname, "../../../..");
const LISTED_WAIT_MS = 60_000;
const IDLE_MS = 20_000;
const STATUS_MS = 1_000;

// The board's sources import each other without extensions, which Vite resolves and Node does not.
NodeModule.registerHooks({
  resolve: (specifier, context, next) => {
    if (/^\.{1,2}\//.test(specifier) && !NodePath.extname(specifier) && context.parentURL) {
      const file = new URL(`${specifier}.ts`, context.parentURL);
      if (NodeFS.existsSync(file)) return next(file.href, context);
    }
    return next(specifier, context);
  },
});
const load = (checkout, path) => {
  const file = NodePath.join(checkout, "apps/board", path);
  return NodeFS.existsSync(file) ? import(NodeURL.pathToFileURL(file).href) : null;
};

const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const percentile = (values, at) =>
  values.toSorted((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * at))] ??
  0;
const round = (value) => Math.round(value * 10) / 10;

async function startEngine(dir) {
  const { connectRpc } = await import("../probe/connection.ts");
  const bin = NodePath.join(REPO, "apps/server/src/bin.ts");
  const base = NodePath.join(dir, "t3");
  const shims = NodePath.join(dir, "bin");
  const gitLog = NodePath.join(dir, "git.log");
  NodeFS.mkdirSync(shims, { recursive: true });
  NodeFS.mkdirSync(NodePath.join(dir, "home"), { recursive: true });
  NodeFS.writeFileSync(gitLog, "");
  const git = NodeChildProcess.execFileSync("sh", ["-c", "command -v git"], {
    encoding: "utf8",
  }).trim();
  NodeFS.writeFileSync(
    NodePath.join(shims, "git"),
    `#!/bin/sh\ncase "$*" in *check-ignore*) echo x >> '${gitLog}';; esac\nexec '${git}' "$@"\n`,
    { mode: 0o755 },
  );
  const env = {
    PATH: `${shims}:${process.env.PATH}`,
    HOME: NodePath.join(dir, "home"),
    T3CODE_HOME: base,
  };
  const port = 41_000 + Math.floor(Math.random() * 8_000);
  const log = NodeFS.openSync(NodePath.join(dir, "engine.log"), "a");
  const child = NodeChildProcess.spawn(
    process.execPath,
    [bin, "serve", "--base-dir", base, "--port", String(port), "--no-browser"],
    { env, stdio: ["ignore", log, log] },
  );
  const stop = async () => {
    child.kill("SIGTERM");
    await Promise.race([
      new Promise((resolve) => child.once("exit", resolve)),
      NodeTimersPromises.setTimeout(8_000).then(() => child.kill("SIGKILL")),
    ]);
  };
  const origin = `http://127.0.0.1:${port}`;
  try {
    for (let attempt = 0; ; attempt += 1) {
      const up = await fetch(`${origin}/.well-known/t3/environment`).then(
        (response) => response.ok,
        () => false,
      );
      if (up) break;
      if (attempt > 120) throw new Error(`The engine did not start. See ${dir}/engine.log.`);
      await NodeTimersPromises.setTimeout(500);
    }
    const token = NodeChildProcess.execFileSync(
      process.execPath,
      [bin, "auth", "session", "issue", "--token-only", "--label", "perf", "--base-dir", base],
      { env, encoding: "utf8" },
    )
      .trim()
      .split("\n")
      .at(-1);
    const gitCalls = () => NodeFS.readFileSync(gitLog, "utf8").length / 2;
    return { origin, token, stop, gitCalls, rpc: await connectRpc(origin, token) };
  } catch (error) {
    await stop();
    throw error;
  }
}

async function seedProject(engine, dir) {
  const helpers = await import("../probe/helpers.ts");
  const ctx = {
    rpc: engine.rpc,
    origin: engine.origin,
    runDir: dir,
    model: "claude-haiku-5-5",
    providerInstance: "claudeAgent",
  };
  const project = await helpers.createProject(ctx, "perf");
  // A thread with no message, so no model runs.
  const threadId = await helpers.launchThread(ctx, project, { title: "Perf agent" });
  return { project, folder: writeFixture(project.root, project.id, threadId) };
}

function serveRenderer(checkout) {
  const dist = NodePath.join(checkout, "apps/board/dist");
  const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
  const server = NodeHttp.createServer((request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    const file = NodePath.join(dist, pathname === "/" ? "index.html" : pathname);
    if (!NodeFS.existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, {
      "content-type": TYPES[NodePath.extname(file)] ?? "application/octet-stream",
    });
    NodeFS.createReadStream(file).pipe(response);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

// Runs in the page before the app: the desktop bridge, a commit counter, and frame and task logs.
const PAGE = ({ origin, token, localState }) => {
  let saved = localState;
  const none = async () => null;
  window.board = {
    reportFirstPaint() {},
    reportEngineConnected() {},
    logConnection() {},
    answerPrompt() {},
    onEngineState: () => () => undefined,
    engineState: async () => ({ phase: "ready", origin, source: "service" }),
    engineToken: async () => ({ ok: true, token }),
    networkAccess: async () => ({ ok: false, detail: "perf" }),
    phoneFirewall: async () => ({ kind: "not_applicable" }),
    readLocalState: async () => saved,
    writeLocalState: async (text) => void (saved = text),
    openRouterCache: { read: none, refresh: none },
    onPstackCommit: () => () => undefined,
    ensurePstack: async () => ({ ok: false, reason: "perf" }),
    listAgentSkills: async () => "",
    listGitWorktrees: none,
    headOnOrigin: none,
    labHeads: none,
    localEditors: async () => [],
    migrateLegacyEvidence: async () => "",
    listArtifacts: (request) => window.__listArtifacts(request),
  };
  const perf = { commits: 0, cards: 0, frames: [], tasks: [], events: [], allTasks: [] };
  window.__perf = perf;
  // Function, class, forwardRef, memo and simple memo components.
  const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);
  // PerformedWork is flag 1. A bailed-out subtree keeps its children from the last commit.
  const visit = (first) => {
    for (let fiber = first; fiber; fiber = fiber.sibling) {
      const before = fiber.alternate;
      if (COMPONENT_TAGS.has(fiber.tag) && (fiber.flags & 1) === 1) {
        if (fiber.child?.memoizedProps?.["data-testid"] === "ticket-frame") perf.cards += 1;
      }
      if (fiber.child && !(before !== null && before.child === fiber.child)) visit(fiber.child);
    }
  };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject: () => 1,
    onCommitFiberRoot: (_id, root) => {
      perf.commits += 1;
      visit(root.current.child);
    },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onScheduleFiberRoot() {},
    checkDCE() {},
  };
  let last = performance.now();
  const frame = (now) => {
    perf.frames.push(now - last);
    last = now;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      perf.tasks.push(entry.duration);
      perf.allTasks.push(entry.duration);
    }
  }).observe({ type: "longtask", buffered: true });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (entry.interactionId > 0) perf.events.push(entry.duration);
    }
  }).observe({ type: "event", durationThreshold: 16 });
};

const reset = (page) =>
  page.evaluate(() =>
    Object.assign(window.__perf, { commits: 0, cards: 0, frames: [], tasks: [], events: [] }),
  );
const read = (page) => page.evaluate(() => ({ ...window.__perf }));

async function drag(page, from, steps, dx, dy) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let step = 1; step <= steps; step += 1) {
    await page.mouse.move(from.x + (dx * step) / steps, from.y + (dy * step) / steps);
    await NodeTimersPromises.setTimeout(8);
  }
}

async function gestures(page) {
  const results = {};
  const center = async (selector, inset = { x: 0.5, y: 0.5 }) => {
    const box = await page.locator(selector).first().boundingBox();
    if (box === null) throw new Error(`${selector} is not on screen`);
    return { x: box.x + box.width * inset.x, y: box.y + box.height * inset.y };
  };
  const measure = async (name, act, release = () => page.mouse.up()) => {
    await reset(page);
    await act();
    const { commits, cards, frames, tasks } = await read(page);
    await release();
    results[name] = {
      commits,
      cards,
      p95FrameMs: round(percentile(frames, 0.95)),
      lateFramesPct: round((100 * frames.filter((ms) => ms > 17.5).length) / frames.length),
      longestTaskMs: round(Math.max(0, ...tasks)),
    };
    await NodeTimersPromises.setTimeout(300);
  };
  const canvas = await page.locator('[data-testid="board-canvas"]').boundingBox();
  const corner = { x: canvas.x + 12, y: canvas.y + 12 };
  await measure("pan", () => drag(page, corner, 60, 120, 60));
  await drag(page, corner, 4, -120, -60);
  await page.mouse.up();
  await measure(
    "zoom",
    async () => {
      await page.mouse.move(corner.x, corner.y);
      await page.keyboard.down("Control");
      for (let step = 0; step < 60; step += 1) {
        await page.mouse.wheel(0, step < 30 ? 1 : -1);
        await NodeTimersPromises.setTimeout(8);
      }
    },
    () => page.keyboard.up("Control"),
  );
  // The agent card is dragged by its header and the note is resized by its corner.
  await measure("ticketDrag", async () =>
    drag(page, await center('[data-testid="ticket-frame"]'), 60, 0, 60),
  );
  await measure("agentDrag", async () =>
    drag(page, await center('[data-testid="free-agent"] header', { x: 0.3, y: 0.5 }), 60, 60, 40),
  );
  await measure("noteResize", async () =>
    drag(page, await center('[data-lane$="perf-note"] [aria-label="Resize"]'), 60, 60, 40),
  );
  return results;
}

/** Each action's slowest input-to-paint time, and how long until its result shows. */
async function actions(page) {
  const results = {};
  const measure = async (name, act, shown) => {
    await reset(page);
    const started = performance.now();
    await act();
    await shown();
    const shownMs = performance.now() - started;
    await NodeTimersPromises.setTimeout(250);
    const { events } = await read(page);
    results[name] = { inpMs: Math.max(0, ...events), shownMs: round(shownMs) };
  };
  const frames = page.locator('[data-testid="ticket-frame"]');
  const second = await frames.nth(1).getAttribute("data-ticket");
  const card = page.locator(`[data-ticket="${second}"]`);
  await measure(
    "openCard",
    () => card.click(),
    () => page.waitForSelector(`[data-ticket="${second}"][aria-pressed="true"]`),
  );
  await card.click({ button: "right" });
  await measure(
    "archiveCard",
    () => page.getByRole("menuitem", { name: "Archive" }).click(),
    () => card.waitFor({ state: "detached" }),
  );
  await measure(
    "switchBoard",
    () => page.getByRole("button", { name: "Perf side-1", exact: true }).first().click(),
    () => page.waitForSelector('[data-testid="orchestrator-card"] h3:has-text("Perf side-1")'),
  );
  await measure(
    "switchBack",
    () => page.getByRole("button", { name: "Perf main", exact: true }).first().click(),
    () => page.waitForSelector('[data-testid="orchestrator-card"] h3:has-text("Perf main")'),
  );
  return results;
}

async function pureWork(checkout) {
  const artifact = await load(checkout, "src/domain/artifact.ts");
  const refs = artifactPaths().map((path) => artifact.classifyArtifact(path));
  const keys = tickets().map((ticket) => ticket.key);
  const group = artifact.indexArtifacts
    ? () => {
        const steps = artifact.indexArtifacts(artifactPaths(), null, (ref) => ref);
        while (!steps.next().done);
      }
    : (artifact.groupArtifacts ?? artifact.groupByTicket);
  const runs = Array.from({ length: 5 }, () => {
    const started = performance.now();
    group(refs, keys);
    return performance.now() - started;
  });
  const { timelineRows } = await load(checkout, "src/chat/timeline.ts");
  const steps = Array.from({ length: 8_000 }, (_, index) => ({
    kind: "tool",
    id: `step-${index}`,
  }));
  const chat = Array.from({ length: 5 }, () => {
    const started = performance.now();
    timelineRows({ runs: [], messages: [], items: steps });
    return performance.now() - started;
  });
  return { groupMs: round(median(runs)), chatRowsMs: round(median(chat)) };
}

async function hostLister(checkout) {
  const listing = await load(checkout, "electron/artifactListing.ts");
  if (listing === null) return null;
  const { createLinuxHost, nodeProcessRunner } = await load(checkout, "electron/wslEngine.ts");
  const host = createLinuxHost({ platform: "linux", distro: null, runner: nodeProcessRunner });
  return (request) => listing.listArtifactPaths(host, undefined, request);
}

async function measureCheckout(checkout, source) {
  // Only this user can open the folder mkdtemp makes, and the engine's log holds its pairing token.
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "agent-board-perf-"));
  const engine = await startEngine(dir);
  let browser;
  let server;
  let churn;
  try {
    const { project, folder } = await seedProject(engine, dir);
    const lister = source === "host" ? await hostLister(checkout) : null;
    server = await serveRenderer(checkout);
    const { chromium } = NodeModule.createRequire(NodePath.join(REPO, "scripts/package.json"))(
      "playwright-core",
    );
    browser = await chromium.launch({ executablePath: process.env.BOARD_PERF_CHROMIUM });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const calls = new Map();
    page.on("websocket", (socket) =>
      socket.on("framesent", ({ payload }) => {
        for (const [, tag] of String(payload).matchAll(/"tag":"([\w.-]+)"/g)) {
          calls.set(tag, (calls.get(tag) ?? 0) + 1);
        }
      }),
    );
    const hostMs = [];
    await page.exposeFunction("__listArtifacts", async (request) => {
      if (lister === null) return null;
      const started = performance.now();
      const answer = await lister(request);
      hostMs.push(performance.now() - started);
      return answer;
    });
    const localState = JSON.stringify({
      lastOpenedBoard: { projectId: project.id, folder: "main" },
    });
    await page.addInitScript(PAGE, { origin: engine.origin, token: engine.token, localState });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForSelector('[data-testid="ticket-frame"]');
    await page.waitForSelector('[data-testid="free-agent"]');
    let step = 0;
    // One agent moves a step a second, as seven busy agents do between them.
    churn = setInterval(() => {
      step += 1;
      NodeFS.writeFileSync(
        NodePath.join(folder, "cloud-runs.json"),
        JSON.stringify(cloudRuns(step)),
      );
      NodeFS.writeFileSync(NodePath.join(folder, `artifacts/P-516/run-0/new-${step}.txt`), "");
    }, STATUS_MS);
    await NodeTimersPromises.setTimeout(2_000);
    await page.evaluate(() => (window.__perf.allTasks = []));
    const gesture = await gestures(page);
    const listed = await page
      .waitForFunction(
        () => performance.getEntriesByName("board:artifacts-listed").at(-1)?.detail ?? null,
        null,
        { timeout: LISTED_WAIT_MS },
      )
      .then(
        (handle) => handle.jsonValue(),
        () => null,
      );
    await NodeTimersPromises.setTimeout(4_000);
    // The first listing, its grouping, and seven agents' status changes all land in this window.
    const longestTaskMs = Math.max(0, ...(await read(page)).allTasks);
    const action = await actions(page);
    clearInterval(churn);
    // Coming back to the board starts its listing over, and the engine's first walk is not idle work.
    await page.evaluate(() => performance.clearMarks("board:artifacts-listed"));
    await page.waitForFunction(
      () => performance.getEntriesByName("board:artifacts-listed").length > 0,
      null,
      { timeout: LISTED_WAIT_MS },
    );
    await NodeTimersPromises.setTimeout(4_000);
    await reset(page);
    calls.clear();
    const gitBefore = engine.gitCalls();
    await NodeTimersPromises.setTimeout(IDLE_MS);
    const perMinute = (count) => Math.round((count * 60_000) / IDLE_MS);
    const engineCalls = Object.fromEntries(
      [...calls].map(([tag, count]) => [tag, perMinute(count)]),
    );
    const { tasks } = await read(page);
    const git = perMinute(engine.gitCalls() - gitBefore);
    await reset(page);
    NodeFS.writeFileSync(
      NodePath.join(folder, "cloud-runs.json"),
      JSON.stringify(
        cloudRuns(0).map((run, at) =>
          at === 1 ? { ...run, state: "failed", reason: "Synthetic" } : run,
        ),
      ),
    );
    await NodeTimersPromises.setTimeout(4_000);
    const statusChange = await read(page);
    return {
      ...(await pureWork(checkout)),
      gestures: gesture,
      actions: action,
      longestTaskMs: round(longestTaskMs),
      firstListing: listed,
      hostListingMs: hostMs.length === 0 ? null : round(median(hostMs)),
      idle: {
        engineCallsPerMin: Object.values(engineCalls).reduce((sum, count) => sum + count, 0),
        byMethod: engineCalls,
        gitCheckIgnorePerMin: git,
        longestTaskMs: round(Math.max(0, ...tasks)),
      },
      cardsRenderedPerStatusChange: statusChange.cards,
      pageErrors: errors,
    };
  } finally {
    clearInterval(churn);
    await browser?.close();
    server?.close();
    await engine.rpc.close().catch(() => undefined);
    await engine.stop();
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
}

const { positionals, values } = NodeUtil.parseArgs({
  allowPositionals: true,
  options: {
    rounds: { type: "string", default: "2" },
    source: { type: "string", default: "host" },
  },
});
const [mode = "run", ...given] = positionals;
const checkouts = (given.length > 0 ? given : [REPO]).map((path) => NodePath.resolve(path));
const loadAverage = () => NodeFS.readFileSync("/proc/loadavg", "utf8").split(" ")[0];
const revision = (checkout) =>
  NodeChildProcess.execFileSync("git", ["rev-parse", "--short=10", "HEAD"], {
    cwd: checkout,
    encoding: "utf8",
  }).trim();
const report = async (checkout) => {
  const before = loadAverage();
  const result = await measureCheckout(checkout, values.source);
  console.log(
    JSON.stringify(
      { revision: revision(checkout), source: values.source, loadAverage: before, ...result },
      null,
      2,
    ),
  );
};
console.log(`fixture ${JSON.stringify(FIXTURE)}`);
if (mode === "ab") {
  const [a, b] = checkouts;
  if (b === undefined) throw new Error("ab needs two checkouts.");
  for (let index = 0; index < Number(values.rounds); index += 1) {
    for (const checkout of index % 2 === 0 ? [a, b] : [b, a]) await report(checkout);
  }
} else {
  await report(checkouts[0]);
}
