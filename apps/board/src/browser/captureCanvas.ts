import { forwardFilesToComposer } from "../chat/composerHandoff";

export async function dataUrlToPngFile(
  dataUrl: string,
  name = "browser-screenshot.png",
): Promise<File> {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  return new File([blob], name, { type: "image/png" });
}

export function canvasToPngFile(
  canvas: HTMLCanvasElement,
  name = "agent-browser-screenshot.png",
): Promise<File | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      resolve(blob === null ? null : new File([blob], name, { type: "image/png" }));
    }, "image/png");
  });
}

export async function sendCanvasScreenshotToChat(
  canvas: HTMLCanvasElement | null,
): Promise<boolean> {
  if (canvas === null) return false;
  const file = await canvasToPngFile(canvas);
  if (file === null) return false;
  return forwardFilesToComposer([file]);
}
