import { useAtomValue } from "@effect/atom-react";
import { assetUrlStateFromResult } from "@t3tools/client-runtime/state/assets";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import { AppText } from "../AppText";
import { assetEnvironment, environmentSession } from "../connection/engine";
import { styles } from "../styles";
import { ChatImage } from "./ChatImage";

export interface ChatMediaHost {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

export function HostImage({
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
