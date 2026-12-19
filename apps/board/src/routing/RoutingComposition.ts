import { type CatalogEntry, CURATED_MODEL_CATALOG } from "../domain/routingCatalog";
import { RoutingService } from "./RoutingService";

export class RoutingComposition {
  readonly service: RoutingService;

  constructor(catalog: ReadonlyArray<CatalogEntry> = CURATED_MODEL_CATALOG) {
    this.service = new RoutingService(catalog);
  }
}
