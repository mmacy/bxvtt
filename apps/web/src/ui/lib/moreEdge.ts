import { useLayoutEffect, type RefObject } from 'react';
import styles from './moreEdge.module.css';

/** Which edges of a scrolling region have more past them. */
export type MoreEdge = 'none' | 'start' | 'end' | 'both';

/** The class of a region that fades at the edges its `data-more` names. */
export const fadesClass = styles.fades;

/** Reads which edges of a scrolling region have more past them, for its `data-more`. */
export function moreEdge(body: HTMLElement): MoreEdge {
  const above = body.scrollTop > 1;
  const below = body.scrollTop + body.clientHeight < body.scrollHeight - 1;
  if (above && below) return 'both';
  if (above) return 'start';
  if (below) return 'end';
  return 'none';
}

/** Keeps a scrolling region's `data-more` true as it scrolls and as it or its content changes size. Give it {@link fadesClass}. */
export function useMoreEdge(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const measure = () => {
      element.dataset['more'] = moreEdge(element);
    };
    measure();
    element.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    for (const child of Array.from(element.children)) observer?.observe(child);
    return () => {
      element.removeEventListener('scroll', measure);
      observer?.disconnect();
    };
  });
}
