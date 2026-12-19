import { MoreHorizontal } from "lucide-react";

import { forwardFilesToComposer } from "../chat/composerHandoff";
import { PopMenu } from "../ui/PopMenu";
import type { PopMenuItem } from "../ui/MenuList";
import { stepZoom } from "./browserControls";
import { dataUrlToPngFile } from "./captureCanvas";
import { browserHost } from "./host";
import { iconButton } from "./styles";
import type { Tab } from "./tabs";

/** Browser actions overflow menu: find, zoom, screenshot to chat, reload without cache, copy URL, open externally. */
export function BrowserMoreMenu({
  tab,
  zoom,
  onZoom,
  onOpenFind,
}: {
  tab: Tab | null;
  zoom: number;
  onZoom: (next: number) => void;
  onOpenFind: () => void;
}) {
  const capture = async () => {
    if (tab === null || browserHost?.captureScreenshot === undefined) return;
    const dataUrl = await browserHost.captureScreenshot(tab.id);
    if (dataUrl === null) return;
    const file = await dataUrlToPngFile(dataUrl);
    forwardFilesToComposer([file]);
  };

  const items: ReadonlyArray<PopMenuItem> = [
    {
      label: "Find in page",
      hint: "Ctrl+F",
      disabled: tab === null || tab.url === "",
      onSelect: onOpenFind,
    },
    {
      label: "Copy URL",
      disabled: tab === null || tab.url === "",
      onSelect: () => {
        if (tab !== null) void navigator.clipboard.writeText(tab.url).catch(() => undefined);
      },
    },
    {
      label: "Open in system browser",
      disabled: tab === null || tab.url === "",
      onSelect: () => {
        if (tab !== null) window.open(tab.url, "_blank", "noopener,noreferrer");
      },
    },
    {
      label: "Reload ignoring cache",
      disabled: tab === null || tab.url === "",
      onSelect: () => {
        if (tab !== null) {
          if (browserHost?.reloadIgnoreCache) browserHost.reloadIgnoreCache(tab.id);
          else browserHost?.reload(tab.id);
        }
      },
    },
    {
      label: "Screenshot to chat",
      disabled: tab === null || browserHost?.captureScreenshot === undefined,
      onSelect: () => void capture(),
    },
    {
      label: "Zoom in",
      hint: `${stepZoom(zoom, 1)}%`,
      disabled: tab === null,
      onSelect: () => onZoom(stepZoom(zoom, 1)),
    },
    {
      label: "Zoom out",
      hint: `${stepZoom(zoom, -1)}%`,
      disabled: tab === null,
      onSelect: () => onZoom(stepZoom(zoom, -1)),
    },
    {
      label: "Reset zoom",
      hint: "100%",
      disabled: tab === null || zoom === 100,
      onSelect: () => onZoom(100),
    },
  ];

  return (
    <PopMenu
      label="Browser options"
      trigger={<MoreHorizontal className="size-4" />}
      items={items}
      triggerClass={iconButton}
    />
  );
}
