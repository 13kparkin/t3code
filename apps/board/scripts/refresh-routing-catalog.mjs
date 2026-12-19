#!/usr/bin/env node
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const PRICE_CHANGE_THRESHOLD = 0.1;
const AA_INDEX_THRESHOLD = 3;

export function diffCatalog(curated, liveModels) {
  const curatedById = new Map(
    curated
      .filter((entry) => entry.openRouterId !== null)
      .map((entry) => [entry.openRouterId, entry]),
  );
  const newModels = [];
  const priceChanges = [];
  const indexShifts = [];

  for (const row of liveModels) {
    const known = curatedById.get(row.id);
    if (known === undefined) {
      newModels.push(row.id);
      continue;
    }
    const inUsd = Number(row.pricing?.prompt) * 1_000_000;
    const outUsd = Number(row.pricing?.completion) * 1_000_000;
    if (Number.isFinite(inUsd) && known.inputPerMTok > 0) {
      const ratio = Math.abs(inUsd - known.inputPerMTok) / known.inputPerMTok;
      if (ratio > PRICE_CHANGE_THRESHOLD) {
        priceChanges.push({
          slug: known.slug,
          field: "inputPerMTok",
          curated: known.inputPerMTok,
          live: Number(inUsd.toFixed(4)),
        });
      }
    }
    if (Number.isFinite(outUsd) && known.outputPerMTok > 0) {
      const ratio = Math.abs(outUsd - known.outputPerMTok) / known.outputPerMTok;
      if (ratio > PRICE_CHANGE_THRESHOLD) {
        priceChanges.push({
          slug: known.slug,
          field: "outputPerMTok",
          curated: known.outputPerMTok,
          live: Number(outUsd.toFixed(4)),
        });
      }
    }
    const liveAa = row.benchmarks?.artificial_analysis?.intelligence_index;
    if (Number.isFinite(liveAa) && Number.isFinite(known.aaIntelligenceIndex)) {
      if (Math.abs(liveAa - known.aaIntelligenceIndex) > AA_INDEX_THRESHOLD) {
        indexShifts.push({
          slug: known.slug,
          curated: known.aaIntelligenceIndex,
          live: liveAa,
        });
      }
    }
  }

  return { newModels, priceChanges, indexShifts };
}

function loadCuratedFromSource(catalogPath) {
  const source = NodeFS.readFileSync(catalogPath, "utf8");
  const rows = [];
  const blockRe =
    /slug:\s*"([^"]+)"[\s\S]*?openRouterId:\s*(?:"([^"]+)"|null)[\s\S]*?inputPerMTok:\s*([0-9.]+)[\s\S]*?outputPerMTok:\s*([0-9.]+)[\s\S]*?aaIntelligenceIndex:\s*([0-9.]+|null)/g;
  for (const match of source.matchAll(blockRe)) {
    rows.push({
      slug: match[1],
      openRouterId: match[2] ?? null,
      inputPerMTok: Number(match[3]),
      outputPerMTok: Number(match[4]),
      aaIntelligenceIndex: match[5] === "null" ? null : Number(match[5]),
    });
  }
  return rows;
}

async function main() {
  const catalogPath = NodePath.resolve(import.meta.dirname, "../src/domain/routingCatalog.ts");
  const curated = loadCuratedFromSource(catalogPath);
  const response = await fetch("https://openrouter.ai/api/v1/models", {
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    console.error(`OpenRouter returned HTTP ${response.status}`);
    process.exit(1);
  }
  const payload = await response.json();
  const diff = diffCatalog(curated, payload.data ?? []);
  console.log(JSON.stringify(diff, null, 2));
}

if (import.meta.url === NodeURL.pathToFileURL(process.argv[1] ?? "").href) {
  await main();
}
