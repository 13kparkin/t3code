import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";

import { diffCatalog } from "./refresh-routing-catalog.mjs";

NodeTest.test(
  "diffCatalog reports new models, >10% price changes, and >3pt AA index shifts",
  () => {
    const curated = [
      {
        slug: "claude-sonnet-5-5",
        openRouterId: "anthropic/claude-sonnet-5-5",
        inputPerMTok: 2,
        outputPerMTok: 10,
        aaIntelligenceIndex: 60,
      },
    ];
    const live = [
      {
        id: "anthropic/claude-sonnet-5-5",
        pricing: { prompt: "0.0000025", completion: "0.00001" },
        benchmarks: { artificial_analysis: { intelligence_index: 65 } },
      },
      {
        id: "vendor/new-model",
        pricing: { prompt: "0.000001", completion: "0.000005" },
      },
    ];
    const diff = diffCatalog(curated, live);
    NodeAssert.deepEqual(diff.newModels, ["vendor/new-model"]);
    NodeAssert.equal(diff.priceChanges.length, 1);
    NodeAssert.equal(diff.priceChanges[0].field, "inputPerMTok");
    NodeAssert.equal(diff.indexShifts.length, 1);
    NodeAssert.equal(diff.indexShifts[0].live, 65);
  },
);
