import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { createThreadFamilyAtoms } from "@t3tools/client-runtime/state/threads";
import { arrayElementsEqual } from "@t3tools/client-runtime/state/entities";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { useContext, useEffect, useMemo } from "react";

import { connectionAtomRuntime } from "../connection/runtime";
import { createDriverLookup } from "../providers/modelTag";
import type { FamilyRow } from "./boardModel";
import { environmentShell } from "./projects";
import { engineProvidersAtom } from "./server";

export const threadFamilies = createThreadFamilyAtoms(
  connectionAtomRuntime,
  environmentShell.stateAtom,
);

const NO_FAMILY: ReadonlyArray<FamilyRow> = [];
const decodeKey = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Tuple([EnvironmentId, Schema.String])),
);

/** The live members of one orchestrator's family, by `[environmentId, orchestratorThreadId]` as JSON. The same list while no member changed. */
const threadFamilyAtom = Atom.family((key: string) => {
  const [environmentId, orchestratorThreadId] = decodeKey(key);
  return Atom.make((get): ReadonlyArray<FamilyRow> => {
    const family = (get(threadFamilies.snapshotAtom(environmentId))?.threads ?? []).filter(
      (thread) =>
        thread.lineage.rootThreadId === orchestratorThreadId &&
        thread.archivedAt === null &&
        thread.deletedAt === null,
    );
    const last = Option.getOrElse(get.self<ReadonlyArray<FamilyRow>>(), () => NO_FAMILY);
    return arrayElementsEqual<FamilyRow>(last, family) ? last : family;
  }).pipe(Atom.withLabel(`board-thread-family:${key}`));
});
const NO_FAMILY_ATOM = Atom.make(NO_FAMILY).pipe(Atom.withLabel("board-thread-family:none"));

/**
 * Every thread under an orchestrator. The shell stream leaves out idle children, so the family
 * is read from the engine and merged behind the shell's rows, which stay current as runs change.
 */
export function useThreadFamily(
  environmentId: EnvironmentId,
  orchestratorThreadId: string | null,
): ReadonlyArray<FamilyRow> {
  const registry = useContext(RegistryContext);
  useEffect(
    () =>
      orchestratorThreadId === null
        ? undefined
        : threadFamilies.mount(registry, environmentId, ThreadId.make(orchestratorThreadId)),
    [registry, environmentId, orchestratorThreadId],
  );
  return useAtomValue(
    orchestratorThreadId === null
      ? NO_FAMILY_ATOM
      : threadFamilyAtom(JSON.stringify([environmentId, orchestratorThreadId])),
  );
}

export function useDriverOf(): (instanceId: string) => string | null {
  const providers = useAtomValue(engineProvidersAtom);
  return useMemo(() => createDriverLookup(providers), [providers]);
}
