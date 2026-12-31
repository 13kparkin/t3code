import { type UIEvent, useCallback, useRef } from "react";

const NEAR_PX = 48;

/**
 * Keeps a scroller at its newest row while the reader is at the bottom, and leaves it alone once
 * they scroll up. Put `scroller` on the scrolling element, `content` on the one element it holds,
 * and `onScroll` on the scroller.
 */
export function useFollowBottom() {
  const box = useRef<HTMLElement | null>(null);
  const atBottom = useRef(true);
  const follow = useCallback((element: HTMLElement | null) => {
    if (element === null) return;
    const observer = new ResizeObserver(() => {
      if (box.current !== null && atBottom.current)
        box.current.scrollTop = box.current.scrollHeight;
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
    onScroll: useCallback(({ currentTarget: element }: UIEvent<HTMLElement>) => {
      atBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_PX;
    }, []),
  };
}
