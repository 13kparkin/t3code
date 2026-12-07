import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { type ComponentProps, createContext } from "react";

import { useMediaFileUrl } from "../state/artifacts";

interface MediaHost {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

/** The thread whose engine serves a reply's files. Without one, a file path shows as alt text. */
export const MediaHostContext = createContext<MediaHost | null>(null);

/** An image file on the engine's host, drawn from its signed URL. */
export function HostImage({
  host,
  path,
  alt,
  ...props
}: ComponentProps<"img"> & { host: MediaHost; path: string }) {
  const url = useMediaFileUrl(host.environmentId, host.threadId, path);
  if (url._tag !== "Success") return <span>{alt || "Image"}</span>;
  return <img {...props} alt={alt} src={url.url} />;
}
