import type { ComponentProps } from "react";
import type { ExtraProps } from "react-markdown";

import { classifyLink } from "./links";
import { MarkdownAnchor } from "./MarkdownAnchor";

/** A link in a board file. A page, PR or issue opens in the system browser; any other link reads as in a reply. */
export function FileAnchor(props: ComponentProps<"a"> & ExtraProps) {
  const kind = props.href === undefined ? null : classifyLink(props.href).kind;
  if (kind !== "web" && kind !== "pull-request" && kind !== "issue") {
    return <MarkdownAnchor {...props} />;
  }
  // Electron's window-open handler sends a new window to the system browser.
  return (
    <a
      href={props.href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-focus underline underline-offset-2"
    >
      {props.children}
    </a>
  );
}
