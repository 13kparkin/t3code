import { createContext, useContext } from "react";

import { AppText } from "../AppText";
import { styles } from "../styles";
import { ChatImage } from "./ChatImage";
import { type ChatMediaHost, HostImage } from "./HostImage";
import { type MarkdownTrust, resolveChatImageSource } from "./imageSource";

export type { ChatMediaHost };
export const MediaHostContext = createContext<ChatMediaHost | null>(null);

export function MarkdownImage({
  url,
  alt,
  trust,
}: {
  url: string | null | undefined;
  alt?: string | null;
  trust?: MarkdownTrust;
}) {
  const host = useContext(MediaHostContext);
  const resolved = resolveChatImageSource(url, trust, host);
  if (resolved.kind === "direct") return <ChatImage uri={resolved.uri} alt={alt} />;
  if (resolved.kind === "host" && host !== null) {
    return <HostImage host={host} path={resolved.path} alt={alt} />;
  }
  return (
    <AppText selectable style={styles.muted}>
      {alt || "Image"}
    </AppText>
  );
}
