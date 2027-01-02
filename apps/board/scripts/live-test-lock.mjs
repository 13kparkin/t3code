#!/usr/bin/env node
// One-slot live-test lease per board with a 30-minute default limit.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export const DEFAULT_TTL_SEC = 30 * 60;
export const MAX_TTL_SEC = 60 * 60;
export const BUSY_EXIT_CODE = 75;

const lockPathFor = (boardDir) => NodePath.join(boardDir, ".locks", "live-test.json");

export function readLock(boardDir) {
  try {
    const raw = NodeFS.readFileSync(lockPathFor(boardDir), "utf8");
    const parsed = JSON.parse(raw);
    const ticket = String(parsed?.ticket ?? "").trim();
    const owner = String(parsed?.owner ?? "").trim();
    const expiresAt = String(parsed?.expiresAt ?? "").trim();
    if (!ticket || !owner || Number.isNaN(Date.parse(expiresAt))) {
      return null;
    }
    return {
      ticket,
      owner,
      acquiredAt: String(parsed?.acquiredAt ?? ""),
      expiresAt,
    };
  } catch {
    return null;
  }
}

const isExpired = (lease, nowMs) => Date.parse(lease.expiresAt) <= nowMs;

const uniqueTmpPath = (lockPath) =>
  `${lockPath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;

const writeLeaseAtomic = (lockPath, lease) => {
  const tmp = uniqueTmpPath(lockPath);
  NodeFS.writeFileSync(tmp, `${JSON.stringify(lease, null, 2)}\n`, { flag: "wx" });
  NodeFS.renameSync(tmp, lockPath);
};

const publishLeaseExclusive = (lockPath, lease) => {
  const tmp = uniqueTmpPath(lockPath);
  NodeFS.writeFileSync(tmp, `${JSON.stringify(lease, null, 2)}\n`, { flag: "wx" });
  try {
    NodeFS.linkSync(tmp, lockPath);
  } finally {
    NodeFS.rmSync(tmp, { force: true });
  }
};

export function acquireLock(boardDir, ticket, owner, ttlSec = DEFAULT_TTL_SEC, nowMs = Date.now()) {
  if (!boardDir || !ticket || !owner) throw new Error("boardDir, ticket, and owner are required");
  if (!Number.isFinite(ttlSec) || ttlSec <= 0 || ttlSec > MAX_TTL_SEC) {
    throw new Error(`ttl must be between 1 and ${MAX_TTL_SEC} seconds`);
  }
  const lockPath = lockPathFor(boardDir);
  NodeFS.mkdirSync(NodePath.dirname(lockPath), { recursive: true });
  const lease = {
    ticket,
    owner,
    acquiredAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + Math.round(ttlSec * 1000)).toISOString(),
  };

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      publishLeaseExclusive(lockPath, lease);
      return { ok: true, lease };
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const existing = readLock(boardDir);
      if (existing !== null && !isExpired(existing, nowMs)) {
        if (existing.ticket === ticket && existing.owner === owner) {
          writeLeaseAtomic(lockPath, lease);
          return { ok: true, lease };
        }
        return { ok: false, heldBy: existing };
      }
      // Small race remains if two callers unlink the same expired lock at once.
      NodeFS.rmSync(lockPath, { force: true });
    }
  }
  return { ok: false, heldBy: readLock(boardDir) };
}

export function releaseLock(boardDir, ticket, owner, nowMs = Date.now()) {
  const lockPath = lockPathFor(boardDir);
  if (!NodeFS.existsSync(lockPath)) return { ok: true, released: false };
  const existing = readLock(boardDir);
  if (
    existing !== null &&
    !isExpired(existing, nowMs) &&
    (existing.ticket !== ticket || existing.owner !== owner)
  ) {
    return { ok: false, heldBy: existing };
  }
  NodeFS.rmSync(lockPath, { force: true });
  return { ok: true, released: true };
}

if (process.argv[1] === NodeURL.fileURLToPath(import.meta.url)) {
  const [command, boardDir, ticket, owner, ...rest] = process.argv.slice(2);
  if (command === "status" && boardDir) {
    console.log(JSON.stringify({ lease: readLock(boardDir) }));
    process.exit(0);
  }
  if ((command === "acquire" || command === "release") && boardDir && ticket && owner) {
    const ttlAt = rest.indexOf("--ttl");
    const ttlSec = ttlAt === -1 ? DEFAULT_TTL_SEC : Number(rest[ttlAt + 1]);
    const result =
      command === "acquire"
        ? acquireLock(boardDir, ticket, owner, ttlSec)
        : releaseLock(boardDir, ticket, owner);
    console.log(JSON.stringify(result));
    if (!result.ok) process.exit(command === "acquire" ? BUSY_EXIT_CODE : 1);
    process.exit(0);
  }
  console.error(
    "usage: live-test-lock.mjs <acquire|release> <boardDir> <ticket> <owner> [--ttl <sec>] | status <boardDir>",
  );
  process.exit(2);
}
