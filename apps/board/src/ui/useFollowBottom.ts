import { type UIEvent, useCallback, useRef } from "react";

const NEAR_PX = 48;
/** A row the reader opens grows the content within this time of their click. */
const OPENING_MS = 200;

const nearBottom = (element: HTMLElement) =>
  element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_PX;

/**
 * Keeps a scroller at its newest row while the reader is at the bottom, and leaves it alone once
 * they scroll up. Put `scroller` on the scrolling element, `content` on the one element it holds,
 * and the handlers on the scroller.
 */
export function useFollowBottom() {
  const box = useRef<HTMLElement | null>(null);
  const atBottom = useRef(true);
  const clickedAt = useRef(Number.NEGATIVE_INFINITY);
  const follow = useCallback((element: HTMLElement | null) => {
    if (element === null) return;
    const observer = new ResizeObserver(() => {
      const scroller = box.current;
      if (scroller === null) return;
      // What the reader just opened stays where they clicked it.
      if (performance.now() - clickedAt.current < OPENING_MS) {
        atBottom.current = nearBottom(scroller);
      } else if (atBottom.current) scroller.scrollTop = scroller.scrollHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return {
    // Both sizes move the bottom: a reply grows the content, and the composer shrinks the scroller.
    scroller: useCallback(
      (element: HTMLElement | null) => {
        box.current = element;
        return follow(element);
      },
      [follow],
    ),
    content: follow,
    onScroll: useCallback(({ currentTarget }: UIEvent<HTMLElement>) => {
      atBottom.current = nearBottom(currentTarget);
    }, []),
    onClickCapture: useCallback(() => {
      clickedAt.current = performance.now();
    }, []),
  };
}
