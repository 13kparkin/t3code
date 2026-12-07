import { classifyMarkdownImageSource } from "@t3tools/shared/markdownLinks";
import { chatMarkdownImageSource } from "@t3tools/shared/markdownPipeline";
import { type ComponentProps, useContext } from "react";
import type { ExtraProps } from "react-markdown";

import { HostImage, MediaHostContext } from "./HostImage";

/** An image in a reply. A path names a file on the engine's host, never one the page can load. */
export function MarkdownImage({ node, src, alt, ...props }: ComponentProps<"img"> & ExtraProps) {
  const host = useContext(MediaHostContext);
  const source = classifyMarkdownImageSource(
    chatMarkdownImageSource(node?.properties ?? { src })?.classifiedSrc,
  );
  if (source._tag === "Direct") return <img {...props} alt={alt} src={source.uri} />;
  if (source._tag === "WorkspaceFile" && host !== null) {
    return <HostImage {...props} alt={alt} host={host} path={source.path} />;
  }
  return <span>{alt || "Image"}</span>;
}
