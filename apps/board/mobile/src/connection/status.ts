import {
  type ConnectionCredential,
  type ConnectionRoute,
  connectionRouteKind,
  type SupervisorConnectionState,
} from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts";

export type EngineStatus =
  | { readonly kind: "loading" }
  | { readonly kind: "unpaired" }
  | {
      readonly kind: "connected";
      readonly environmentId: EnvironmentId;
      readonly label: string;
    }
  | {
      readonly kind: "connecting" | "reconnecting";
      readonly environmentId: EnvironmentId;
      readonly label: string;
      /** The PC has not answered, and no saved address reaches it from another network. */
      readonly lanOnlyOutage: boolean;
    }
  | {
      readonly kind: "refused";
      readonly environmentId: EnvironmentId;
      readonly label: string;
      readonly detail: string;
    };

export const LAN_ONLY_NOTICE =
  "Can't reach your PC. This phone is paired for the PC's network only. To use it elsewhere, press Pair from anywhere in Settings, Phone on the PC, then unpair this phone and scan the new code.";

// A T3 Connect tunnel is a "public" route. Its zone is deployment config, so no host name is matched.
const reachesOffNetwork = (route: ConnectionRoute) => {
  const kind = connectionRouteKind(route);
  return kind === "public" || kind === "relay";
};

export function pairedEngineStatus(
  environmentId: EnvironmentId,
  label: string,
  state: SupervisorConnectionState,
  routes: ReadonlyArray<ConnectionRoute>,
): EngineStatus {
  // A retry keeps the last failure; a first attempt and a session just lost have none.
  const lanOnlyOutage =
    (state.phase === "offline" || state.lastFailure !== null) && !routes.some(reachesOffNetwork);
  switch (state.phase) {
    case "connected":
      return { kind: "connected", environmentId, label };
    case "blocked":
      return {
        kind: "refused",
        environmentId,
        label,
        detail: state.lastFailure?.detail ?? "The engine refused this phone.",
      };
    case "offline":
    case "backoff":
      return { kind: "reconnecting", environmentId, label, lanOnlyOutage };
    case "available":
    case "connecting":
      return { kind: "connecting", environmentId, label, lanOnlyOutage };
  }
}

export const isLanOnlyOutage = (status: EngineStatus) =>
  "lanOnlyOutage" in status && status.lanOnlyOutage;

export const isBoundToPhone = (credential: ConnectionCredential) =>
  credential._tag === "DpopConnectionCredential";
