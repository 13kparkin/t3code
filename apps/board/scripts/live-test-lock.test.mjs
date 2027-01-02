import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeURL from "node:url";

import { acquireLock, BUSY_EXIT_CODE, readLock, releaseLock } from "./live-test-lock.mjs";

const SCRIPT = NodePath.join(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "live-test-lock.mjs",
);

function makeBoardDir() {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "live-test-lock-"));
  return { dir, cleanup: () => NodeFS.rmSync(dir, { recursive: true, force: true }) };
}

NodeTest.test(
  "acquires once, refuses a second owner while active, refreshes same owner, and releases cleanly",
  () => {
    const { dir, cleanup } = makeBoardDir();
    const now = Date.parse("2027-01-02T10:00:00Z");
    try {
      const first = acquireLock(dir, "T-1", "sup-1", 1800, now);
      NodeAssert.equal(first.ok, true);
      NodeAssert.equal(readLock(dir)?.owner, "sup-1");

      const busy = acquireLock(dir, "T-2", "sup-2", 1800, now + 60_000);
      NodeAssert.equal(busy.ok, false);
      NodeAssert.equal(busy.heldBy?.ticket, "T-1");

      const refreshed = acquireLock(dir, "T-1", "sup-1", 1800, now + 120_000);
      NodeAssert.equal(refreshed.ok, true);

      const wrongRelease = releaseLock(dir, "T-2", "sup-2", now + 120_000);
      NodeAssert.equal(wrongRelease.ok, false);

      const released = releaseLock(dir, "T-1", "sup-1", now + 120_000);
      NodeAssert.equal(released.ok, true);
      NodeAssert.equal(readLock(dir), null);
    } finally {
      cleanup();
    }
  },
);

NodeTest.test("reclaims an expired or corrupt lease automatically", () => {
  const { dir, cleanup } = makeBoardDir();
  const now = Date.parse("2027-01-02T10:00:00Z");
  try {
    acquireLock(dir, "T-1", "sup-1", 1800, now);
    const reclaimed = acquireLock(dir, "T-2", "sup-2", 1800, now + 1800_000);
    NodeAssert.equal(reclaimed.ok, true);
    NodeAssert.equal(readLock(dir)?.owner, "sup-2");

    NodeFS.writeFileSync(NodePath.join(dir, ".locks", "live-test.json"), "{corrupt");
    const afterCorrupt = acquireLock(dir, "T-3", "sup-3", 1800, now + 1801_000);
    NodeAssert.equal(afterCorrupt.ok, true);
    NodeAssert.equal(readLock(dir)?.owner, "sup-3");
  } finally {
    cleanup();
  }
});

NodeTest.test("CLI exits 75 when another supervisor holds the lease", () => {
  const { dir, cleanup } = makeBoardDir();
  try {
    const first = NodeChildProcess.spawnSync(process.execPath, [
      SCRIPT,
      "acquire",
      dir,
      "T-1",
      "sup-1",
    ]);
    NodeAssert.equal(first.status, 0);
    const second = NodeChildProcess.spawnSync(process.execPath, [
      SCRIPT,
      "acquire",
      dir,
      "T-2",
      "sup-2",
    ]);
    NodeAssert.equal(second.status, BUSY_EXIT_CODE);
    const rel = NodeChildProcess.spawnSync(process.execPath, [
      SCRIPT,
      "release",
      dir,
      "T-1",
      "sup-1",
    ]);
    NodeAssert.equal(rel.status, 0);

    const badTtl = NodeChildProcess.spawnSync(process.execPath, [
      SCRIPT,
      "acquire",
      dir,
      "T-1",
      "sup-1",
      "--ttl",
      "3601",
    ]);
    NodeAssert.equal(badTtl.status, 1);
  } finally {
    cleanup();
  }
});
