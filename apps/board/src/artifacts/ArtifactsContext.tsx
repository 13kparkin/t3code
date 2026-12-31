import { createContext, useContext } from "react";

import type { ArtifactIndex } from "../domain/artifact";
import type { FilesBoard } from "../files/target";
import type { Artifact } from "../store/artifacts";

export interface ArtifactsValue {
  /** The roots a file is opened under, and the threads it is served and reported under. */
  readonly files: FilesBoard;
  readonly boardId: string;
  /** The board folder on the engine's host, which file notes read under. */
  readonly boardDir: string;
  readonly index: ArtifactIndex<Artifact>;
  /** Files the Artifacts area shows, because no ticket on the board claims them. */
  readonly boardFiles: ReadonlyArray<Artifact>;
  /** The listing has answered at least once, so a missing file is really missing. */
  readonly loaded: boolean;
  readonly open: (artifact: Pick<Artifact, "absolutePath">) => void;
}

const ArtifactsContext = createContext<ArtifactsValue | null>(null);

export const ArtifactsProvider = ArtifactsContext.Provider;

export function useArtifacts(): ArtifactsValue {
  const value = useContext(ArtifactsContext);
  if (value === null) throw new Error("useArtifacts needs an ArtifactsProvider");
  return value;
}
