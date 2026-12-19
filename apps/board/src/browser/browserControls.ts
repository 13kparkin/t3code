import { Atom, type AtomRegistry } from "effect/reactivity";

export const MIN_BROWSER_ZOOM = 50;
export const MAX_BROWSER_ZOOM = 200;
export const ZOOM_STEP = 10;

export const clampZoom = (percent: number): number =>
  Math.min(MAX_BROWSER_ZOOM, Math.max(MIN_BROWSER_ZOOM, Math.round(percent)));

export const stepZoom = (percent: number, delta: -1 | 1): number =>
  clampZoom(percent + delta * ZOOM_STEP);

export const zoomFactor = (percent: number): number => clampZoom(percent) / 100;

export interface AnnotationRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface AnnotationDraft {
  readonly rect: AnnotationRect;
  readonly note: string;
  readonly threadId: string;
  readonly tabId: string;
}

const pct = (value: number) => `${Math.round(Math.min(100, Math.max(0, value)))}%`;

export function normalizeDragRect(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  boundsWidth: number,
  boundsHeight: number,
): AnnotationRect {
  const safeW = Math.max(1, boundsWidth);
  const safeH = Math.max(1, boundsHeight);
  const left = Math.min(startX, endX);
  const top = Math.min(startY, endY);
  const width = Math.abs(endX - startX);
  const height = Math.abs(endY - startY);
  return {
    x: Math.min(100, Math.max(0, (left / safeW) * 100)),
    y: Math.min(100, Math.max(0, (top / safeH) * 100)),
    width: Math.min(100, Math.max(0, (width / safeW) * 100)),
    height: Math.min(100, Math.max(0, (height / safeH) * 100)),
  };
}

export function formatAnnotationMessage(draft: AnnotationDraft): string {
  const { rect, note, tabId, threadId } = draft;
  const trimmed = note.trim();
  const region =
    rect.width < 1 && rect.height < 1
      ? `point (${pct(rect.x)}, ${pct(rect.y)})`
      : `region (${pct(rect.x)}, ${pct(rect.y)}, ${pct(rect.width)}×${pct(rect.height)})`;
  return `Browser annotation on tab ${tabId} (thread ${threadId}) at ${region}:\n${trimmed}`;
}

export const miniPlayerOpenAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("browser-mini-player"),
);

export const setMiniPlayerOpen = (registry: AtomRegistry.AtomRegistry, open: boolean): void => {
  registry.set(miniPlayerOpenAtom, open);
};

export const shouldOpenFind = (event: {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}): boolean => (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f";

export const browserZoomByTabAtom = Atom.make<Readonly<Record<string, number>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("browser-zoom-by-tab"),
);

export const zoomForTab = (map: Readonly<Record<string, number>>, tabId: string | null): number =>
  tabId === null ? 100 : (map[tabId] ?? 100);

export const setTabZoom = (
  registry: AtomRegistry.AtomRegistry,
  tabId: string,
  percent: number,
): void => {
  const next = clampZoom(percent);
  const current = registry.get(browserZoomByTabAtom);
  if (next === 100) {
    const { [tabId]: _removed, ...rest } = current;
    registry.set(browserZoomByTabAtom, rest);
  } else {
    registry.set(browserZoomByTabAtom, { ...current, [tabId]: next });
  }
};

export const pruneTabZoom = (registry: AtomRegistry.AtomRegistry, tabId: string): void => {
  const current = registry.get(browserZoomByTabAtom);
  if (!(tabId in current)) return;
  const { [tabId]: _removed, ...rest } = current;
  registry.set(browserZoomByTabAtom, rest);
};

export const browserFindOpenAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("browser-find-open"),
);
