import { classifyMarkdownImageSource } from "@t3tools/shared/markdownLinks";
import { chatMarkdownImageSource } from "@t3tools/shared/markdownPipeline";
import { type ComponentProps, useContext } from "react";
import type { ExtraProps } from "react-markdown";

import { ChatImageButton } from "./ChatImageButton";
import { HostImage, MediaHostContext } from "./HostImage";

export function MarkdownImage({ node, src, alt, ...props }: ComponentProps<"img"> & ExtraProps) {
  const host = useContext(MediaHostContext);
  const source = classifyMarkdownImageSource(
    chatMarkdownImageSource(node?.properties ?? { src })?.classifiedSrc,
  );
  if (source._tag === "Direct") return <ChatImageButton {...props} alt={alt} src={source.uri} />;
  if (source._tag === "WorkspaceFile" && host !== null) {
    return <HostImage {...props} alt={alt} host={host} path={source.path} />;
  }
  return <span>{alt || "Image"}</span>;
}
