import {
  isWorkspaceImagePreviewPath,
  isWorkspaceVideoPreviewPath,
} from "@t3tools/shared/filePreview";
import type { ReactNode } from "react";

import { ImageBody } from "./ImageBody";
import { PathOnly } from "./PathOnly";
import { PdfBody } from "./PdfBody";
import { TextBody } from "./TextBody";
import { VideoBody } from "./VideoBody";
import type { FileTarget } from "./target";

export function FilePreview({
  target,
  textBody,
}: {
  target: FileTarget;
  /** A body the caller draws for a file's text instead of the default, or undefined to keep the default. */
  textBody?: (text: string) => ReactNode | undefined;
}) {
  if (isWorkspaceVideoPreviewPath(target.path)) {
    return (
      <PathOnly target={target}>
        <VideoBody target={target} />
      </PathOnly>
    );
  }
  if (isWorkspaceImagePreviewPath(target.path)) {
    return (
      <PathOnly target={target}>
        <ImageBody target={target} />
      </PathOnly>
    );
  }
  if (/\.pdf$/i.test(target.path)) {
    return (
      <PathOnly target={target}>
        <PdfBody target={target} />
      </PathOnly>
    );
  }
  return <TextBody target={target} textBody={textBody} />;
}
