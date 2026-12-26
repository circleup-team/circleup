import { useLayoutEffect, useState, type RefObject } from 'react';

/**
 * Whether an element is narrower than {@code width} pixels. Follows the element, not the window: a
 * pane can be narrow on a wide screen.
 */
export function useNarrow(ref: RefObject<HTMLElement | null>, width: number): boolean {
  const [narrow, setNarrow] = useState(false);
  // Before the first paint, so nothing jumps.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = () => setNarrow(element.clientWidth < width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, width]);
  return narrow;
}
