import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { createPstack } from "./pstack";
import { createLinuxHost, type ProcessRunner } from "./wslEngine";

/** A Linux host that runs each script with `sh` in a temporary HOME, clones from a local repo, and holds a fetch until `fetched`. */
function hostIn(home: string, remote: string, fetched: Promise<void> = Promise.resolve()) {
  const scripts: string[] = [];
  const running = new Set<Promise<unknown>>();
  const runner: ProcessRunner = {
    run: async (_command, _args, options) => {
      if (options.stdin?.includes("fetch") === true) await fetched;
      scripts.push(options.stdin ?? "");
      const script = (options.stdin ?? "").replaceAll(
        "https://github.com/13kparkin/pstack-t3",
        remote,
      );
      const result = NodeChildProcess.spawnSync("sh", ["-s"], {
        input: script,
        env: { ...process.env, HOME: home },
        encoding: "utf8",
      });
      return { exitCode: result.status, stdout: result.stdout, stderr: result.stderr };
    },
    start: () => {
      throw new Error("unused");
    },
  };
  const { shell } = createLinuxHost({ platform: "linux", distro: null, runner });
  const host = {
    shell: (...call: Parameters<typeof shell>) => {
      const result = shell(...call);
      running.add(result);
      return result;
    },
  };
  return { host, scripts, idle: () => Promise.all(running) };
}

const ignore = () => undefined;

const git = (cwd: string, ...args: string[]) =>
  NodeChildProcess.execFileSync(
    "git",
    ["-c", "user.email=t@example.invalid", "-c", "user.name=t", ...args],
    { cwd, encoding: "utf8" },
  ).trim();

function makeRemote(root: string) {
  const remote = NodePath.join(root, "remote");
  NodeFS.mkdirSync(NodePath.join(remote, "skills", "how"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(remote, "skills", "how", "SKILL.md"), "v1\n");
  git(remote, "init", "-q", "-b", "main");
  git(remote, "add", ".");
  git(remote, "commit", "-q", "-m", "v1");
  return remote;
}

describe("the pstack-t3 checkout", () => {
  let root = "";
  let home = "";
  beforeEach(() => {
    root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pstack-test-"));
    home = NodePath.join(root, "home");
    NodeFS.mkdirSync(home);
  });
  afterEach(() => NodeFS.rmSync(root, { recursive: true, force: true }));
  const skill = () =>
    NodeFS.readFileSync(`${home}/.agent-board/pstack-t3/skills/how/SKILL.md`, "utf8");

  it("Given no checkout, when two sends ask at once, then it clones once and both get its folder", async () => {
    const remote = makeRemote(root);
    const { host, scripts } = hostIn(home, remote);
    const pstack = createPstack(host, ignore);
    const [first, second] = await Promise.all([pstack.ensure(), pstack.ensure()]);
    expect(first).toEqual({
      ok: true,
      dir: `${home}/.agent-board/pstack-t3`,
      commit: git(remote, "rev-parse", "HEAD"),
    });
    expect(second).toEqual(first);
    expect(scripts.filter((script) => script.includes("git clone"))).toHaveLength(1);
    expect(skill()).toBe("v1\n");
  });

  it("Given a newer remote commit, when a send asks while the fetch runs, then it gets the checkout as it is, and the newer one once the fetch ends", async () => {
    const remote = makeRemote(root);
    const first = hostIn(home, remote);
    await createPstack(first.host, ignore).ensure();
    await first.idle();
    NodeFS.writeFileSync(NodePath.join(remote, "skills", "how", "SKILL.md"), "v2\n");
    git(remote, "commit", "-q", "-am", "v2");
    const fetched = Promise.withResolvers<void>();
    const { host, idle } = hostIn(home, remote, fetched.promise);
    const commits: string[] = [];
    const pstack = createPstack(host, (commit) => commits.push(commit));
    const before = await pstack.ensure();
    expect(before).toMatchObject({ ok: true });
    expect(await pstack.ensure()).toEqual(before);
    expect(skill()).toBe("v1\n");
    fetched.resolve();
    await idle();
    expect(skill()).toBe("v2\n");
    const newest = git(remote, "rev-parse", "HEAD");
    expect(commits).toEqual([newest]);
    expect(await pstack.ensure()).toEqual({ ...before, commit: newest });
  });

  it("Given a checkout that is already the newest, when the refresh ends, then no commit is announced", async () => {
    const { host, idle } = hostIn(home, makeRemote(root));
    const commits: string[] = [];
    await createPstack(host, (commit) => commits.push(commit)).ensure();
    await idle();
    expect(commits).toEqual([]);
  });

  it("Given an unreachable remote, when the refresh fails, then the checkout stays and is returned", async () => {
    const remote = makeRemote(root);
    const cloned = hostIn(home, remote);
    await createPstack(cloned.host, ignore).ensure();
    await cloned.idle();
    NodeFS.rmSync(remote, { recursive: true });
    const { host, idle } = hostIn(home, remote);
    const commits: string[] = [];
    const pstack = createPstack(host, (commit) => commits.push(commit));
    const first = await pstack.ensure();
    await idle();
    expect(first.ok).toBe(true);
    expect(commits).toEqual([]);
    expect(await pstack.ensure()).toEqual(first);
    expect(skill()).toBe("v1\n");
  });

  it("Given a checkout deleted since it was found, when a send asks for a fresh look, then it is cloned again", async () => {
    const { host, idle } = hostIn(home, makeRemote(root));
    const pstack = createPstack(host, ignore);
    await pstack.ensure();
    await idle();
    NodeFS.rmSync(`${home}/.agent-board/pstack-t3`, { recursive: true });
    expect((await pstack.ensure(true)).ok).toBe(true);
    expect(skill()).toBe("v1\n");
  });

  it("Given no checkout and an unreachable remote, when it runs, then it reports why", async () => {
    const result = await createPstack(
      hostIn(home, NodePath.join(root, "missing")).host,
      ignore,
    ).ensure();
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toContain("could not be fetched");
  });
});
