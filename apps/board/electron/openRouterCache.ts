import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  CURATED_MODEL_CATALOG,
  LIVE_CACHE_TTL_MS,
  type LiveCatalogModel,
  LivePricingSnapshot,
} from "../src/domain/routingCatalog";
import { createLocalStateFile } from "./localState";

export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";
export const MAX_OPENROUTER_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;

const decodeSnapshot = Schema.decodeUnknownOption(Schema.fromJsonString(LivePricingSnapshot));

const RawPricing = Schema.Struct({
  prompt: Schema.optionalKey(Schema.NullOr(Schema.String)),
  completion: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const RawBenchmarks = Schema.Struct({
  artificial_analysis: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        intelligence_index: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
      }),
    ),
  ),
});

const RawModelId = Schema.Struct({
  id: Schema.String,
});
const decodeRawModelId = Schema.decodeUnknownOption(RawModelId);

const RawModel = Schema.Struct({
  id: Schema.String,
  pricing: Schema.optionalKey(Schema.NullOr(RawPricing)),
  benchmarks: Schema.optionalKey(Schema.NullOr(RawBenchmarks)),
});
const decodeRawModel = Schema.decodeUnknownOption(RawModel);

const RawResponse = Schema.Struct({
  data: Schema.Array(Schema.Unknown),
});
const decodeRawResponse = Schema.decodeUnknownOption(Schema.fromJsonString(RawResponse));

const TRACKED_OPENROUTER_IDS = new Set(
  CURATED_MODEL_CATALOG.flatMap((entry) =>
    entry.openRouterId === null ? [] : [entry.openRouterId],
  ),
);

function parsePerMTok(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw.trim() === "") return null;
  const perToken = Number(raw);
  if (!Number.isFinite(perToken) || perToken < 0) return null;
  return Number((perToken * 1_000_000).toFixed(4));
}

function extractSnapshot(
  rawJson: string,
  fetchedAt: string,
  etag: string | null,
  trackedIds: ReadonlySet<string>,
): LivePricingSnapshot | null {
  const parsed = decodeRawResponse(rawJson);
  if (Option.isNone(parsed)) return null;
  const models: Record<string, LiveCatalogModel> = {};
  for (const item of parsed.value.data) {
    const idRow = decodeRawModelId(item);
    if (Option.isNone(idRow) || !trackedIds.has(idRow.value.id)) continue;
    const decoded = decodeRawModel(item);
    if (Option.isNone(decoded)) continue;
    const row = decoded.value;
    const inputPerMTok = parsePerMTok(row.pricing?.prompt);
    const outputPerMTok = parsePerMTok(row.pricing?.completion);
    if (inputPerMTok === null || outputPerMTok === null) continue;
    models[row.id] = {
      openRouterId: row.id,
      inputPerMTok,
      outputPerMTok,
      aaIntelligenceIndex: row.benchmarks?.artificial_analysis?.intelligence_index ?? null,
    };
  }
  return { schemaVersion: 1, fetchedAt, etag, models };
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string | null> {
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null && Number(contentLength) > maxBytes) return null;
  if (response.body === null) {
    const text = await response.text();
    return Buffer.byteLength(text, "utf8") > maxBytes ? null : text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
}

async function fetchHttpsOnly(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  headers: Readonly<Record<string, string>>,
  timeoutMs: number,
): Promise<Response> {
  const signal = AbortSignal.timeout(timeoutMs);
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const parsed = new URL(current);
    if (parsed.protocol !== "https:") {
      throw new Error(`refused non-HTTPS redirect: ${current}`);
    }
    if (parsed.hostname !== "openrouter.ai" && !parsed.hostname.endsWith(".openrouter.ai")) {
      throw new Error(`refused cross-origin redirect: ${current}`);
    }
    const response = await fetchImpl(current, {
      method: "GET",
      headers,
      redirect: "manual",
      credentials: "omit",
      signal,
    });
    if (response.status >= 300 && response.status < 400 && response.status !== 304) {
      await response.body?.cancel();
      const location = response.headers.get("location");
      if (location === null) throw new Error("redirect missing location header");
      current = new URL(location, current).toString();
      continue;
    }
    return response;
  }
  throw new Error("too many redirects");
}

export interface OpenRouterCacheOptions {
  readonly filePath: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly now?: () => number;
  readonly trackedIds?: ReadonlySet<string>;
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
  readonly ttlMs?: number;
}

export function createOpenRouterCache(options: OpenRouterCacheOptions) {
  const store = createLocalStateFile(options.filePath);
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const trackedIds = options.trackedIds ?? TRACKED_OPENROUTER_IDS;
  const maxBytes = options.maxBytes ?? MAX_OPENROUTER_BYTES;
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
  const ttlMs = options.ttlMs ?? LIVE_CACHE_TTL_MS;

  let inflight: Promise<LivePricingSnapshot | null> | null = null;

  const read = (): LivePricingSnapshot | null => {
    const raw = store.read();
    if (raw === "") return null;
    return Option.getOrNull(decodeSnapshot(raw));
  };

  const refresh = async (force = false): Promise<LivePricingSnapshot | null> => {
    const cached = read();
    const nowMs = now();
    if (!force && cached !== null) {
      const fetchedMs = Date.parse(cached.fetchedAt);
      if (!Number.isNaN(fetchedMs) && nowMs - fetchedMs < ttlMs) {
        return cached;
      }
    }
    if (inflight !== null) return inflight;
    inflight = (async () => {
      try {
        const headers: Record<string, string> = {};
        if (cached?.etag) headers["if-none-match"] = cached.etag;
        const response = await fetchHttpsOnly(fetchImpl, OPENROUTER_MODELS_URL, headers, timeoutMs);
        const nowIso = new Date(now()).toISOString();
        if (response.status === 304 && cached !== null) {
          const renewed: LivePricingSnapshot = { ...cached, fetchedAt: nowIso };
          store.write(JSON.stringify(renewed));
          return renewed;
        }
        if (!response.ok) return cached;
        const body = await readBoundedText(response, maxBytes);
        if (body === null) return cached;
        const snapshot = extractSnapshot(body, nowIso, response.headers.get("etag"), trackedIds);
        if (snapshot === null) return cached;
        store.write(JSON.stringify(snapshot));
        return snapshot;
      } catch {
        return cached;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  };

  return { read, refresh };
}
