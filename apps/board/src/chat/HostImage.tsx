import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ComponentProps, createContext } from "react";

import { useMediaFileUrl } from "../state/artifacts";
import { ChatImageButton } from "./ChatImageButton";

interface MediaHost {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

export const MediaHostContext = createContext<MediaHost | null>(null);

export function HostImage({
  host,
  path,
  alt,
  ...props
}: ComponentProps<"img"> & { host: MediaHost; path: string }) {
  const url = useMediaFileUrl(host.environmentId, host.threadId, path);
  if (url._tag !== "Success") return <span>{alt || "Image"}</span>;
  return <ChatImageButton {...props} alt={alt} src={url.url} />;
}
