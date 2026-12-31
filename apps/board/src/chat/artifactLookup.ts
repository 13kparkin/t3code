import { createContext, useContext, useSyncExternalStore } from "react";

import type { ArtifactIndex } from "../domain/artifact";
import { type Artifact, artifactAt } from "../store/artifacts";
import { findArtifact } from "./links";

type Names = Pick<ArtifactIndex<Artifact>, "byName">;

/**
 * The board's artifacts as the chat's links read them. The artifact list refreshes about as often as
 * tokens arrive, so a link subscribes to its own match instead of to the list: only a link whose
 * artifact appeared or went away renders again.
 */
export class ArtifactLookup {
  private index: Names = { byName: new Map() };
  private readonly listeners = new Set<() => void>();
  private opener: (artifact: Artifact) => void = () => undefined;

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  update(index: Names, open: (artifact: Artifact) => void) {
    this.opener = open;
    if (index === this.index) return;
    this.index = index;
    this.listeners.forEach((listener) => listener());
  }

  /** The absolute path of the artifact a link names, which is what a link renders from. */
  readonly match = (path: string): string | null =>
    findArtifact(path, this.index)?.absolutePath ?? null;

  readonly open = (absolutePath: string) => {
    const artifact = artifactAt(this.index, absolutePath);
    if (artifact !== undefined) this.opener(artifact);
  };
}

export const ArtifactLookupContext = createContext(new ArtifactLookup());

/** The artifact a path names, as its absolute path, or null. Renders again only when that answer changes. */
export function useArtifactMatch(path: string | null): string | null {
  const lookup = useContext(ArtifactLookupContext);
  const match = () => (path === null ? null : lookup.match(path));
  return useSyncExternalStore(lookup.subscribe, match, match);
}
