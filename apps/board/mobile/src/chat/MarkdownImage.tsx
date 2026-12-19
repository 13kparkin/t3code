import { useAtomValue } from "@effect/atom-react";
import { assetUrlStateFromResult } from "@t3tools/client-runtime/state/assets";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { createContext, useContext } from "react";

import { AppText } from "../AppText";
import { assetEnvironment, environmentSession } from "../connection/engine";
import { styles } from "../styles";
import { ChatImage } from "./ImageLightbox";
import { type MarkdownTrust, resolveChatImageSource } from "./imageSource";

export interface ChatMediaHost {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

export const MediaHostContext = createContext<ChatMediaHost | null>(null);

function HostImage({
  host,
  path,
  alt,
}: {
  host: ChatMediaHost;
  path: string;
  alt?: string | null;
}) {
  const result = useAtomValue(
    assetEnvironment.createUrl({
      environmentId: host.environmentId,
      input: {
        resource: {
          _tag: "media-file",
          threadId: ThreadId.make(host.threadId),
          path,
        },
      },
    }),
  );
  const connection = useAtomValue(
    environmentSession.preparedConnectionValueAtom(host.environmentId),
  );
  const url = assetUrlStateFromResult(
    result,
    connection._tag === "Some" ? connection.value.httpBaseUrl : null,
  );
  if (url._tag !== "Success") {
    return (
      <AppText selectable style={styles.muted}>
        {alt || "Image"}
      </AppText>
    );
  }
  return <ChatImage uri={url.url} alt={alt} />;
}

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
