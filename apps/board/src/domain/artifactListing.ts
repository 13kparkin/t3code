/** One board folder to list on the engine's own machine, with the token of the listing already held. */
export interface ArtifactListingRequest {
  /** The project's absolute root. */
  readonly root: string;
  /** The board's folder name under `.agentboard`. */
  readonly folder: string;
  readonly token: string | null;
}

export interface ArtifactListing {
  readonly token: string;
  /** Paths under the board folder, one per line, or null when they still match the request's token. */
  readonly paths: string | null;
}

const HEADER = /^(same|list) ([0-9a-f]{64})\n/;

/** Reads the listing script's output. Null means the script did not finish, which never reads as an empty board. */
export function parseListing(stdout: string): ArtifactListing | null {
  const match = HEADER.exec(stdout);
  if (match?.[2] === undefined) return null;
  return {
    token: match[2],
    paths: match[1] === "same" ? null : stdout.slice(match[0].length),
  };
}
