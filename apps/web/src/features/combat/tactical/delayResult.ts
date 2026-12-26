/**
 * Whether the order strip shows where a member went after **Act last**. On a phone the strip is one line that scrolls
 * sideways, and the end of the order can be out of view. The folded battle sheet then says whom the member follows.
 */
import type { TacticalView } from '@bxvtt/shared/bxapi';
import { useEffect, type RefObject } from 'react';
import { useUndirectedTurn } from './frameHooks';
import { useTacticalUi } from './state';

/** How long the sheet says the result, as long as an info toast stays. */
const RESULT_MS = 5000;

/**
 * Whether the strip shows the whole of a member's place once it has scrolled to where it goes.
 *
 * @param target - Where the strip's own scroll goes, or `null` when it stays where it is.
 */
function showsPlace(strip: HTMLElement, memberId: string, target: number | null): boolean {
  const place = strip.querySelector(`[data-place="${memberId}"]`)?.getBoundingClientRect();
  if (place === undefined || strip.scrollWidth <= strip.clientWidth) return true;
  const label = strip.querySelector<HTMLElement>('[data-strip-label]')?.offsetWidth ?? 0;
  const left = Math.min(target ?? strip.scrollLeft, strip.scrollWidth - strip.clientWidth);
  const start = strip.scrollLeft + place.left - strip.getBoundingClientRect().left;
  // The label stays over the strip's left edge. A pixel is the rounding of the two scrolls.
  return start >= left + label - 1 && start + place.width <= left + strip.clientWidth + 1;
}

/**
 * Has the folded battle sheet say what **Act last** did, for {@link RESULT_MS} or until the next command, when the strip
 * doesn't show the member's whole new place. It waits for the strip to show the new order.
 *
 * @param wraps - Whether the strip wraps its places, beside a dock that has no folded sheet.
 * @param targetOf - Where the strip's own scroll goes, or `null` when it stays where it is.
 */
export function useDelayResult(
  strip: RefObject<HTMLElement | null>,
  view: TacticalView,
  wraps: boolean,
  targetOf: (strip: HTMLElement) => number | null,
): void {
  const result = useTacticalUi((s) => s.result);
  const setResult = useTacticalUi((s) => s.setResult);
  const sayResult = useTacticalUi((s) => s.sayResult);
  const undirected = useUndirectedTurn();
  const memberId = result?.memberId ?? null;
  const said = result?.said === true;
  const there = memberId !== null && view.round_open && view.delayed.includes(memberId);
  useEffect(() => {
    if (memberId === null) return;
    // The round is over, or a save from before the delay is back.
    if (wraps || (said && !there)) setResult(null);
    if (wraps || said || !there || undirected || strip.current === null) return;
    if (showsPlace(strip.current, memberId, targetOf(strip.current))) setResult(null);
    else sayResult();
  }, [strip, targetOf, memberId, said, there, wraps, undirected, setResult, sayResult]);
  useEffect(() => {
    // The sheet has no line while the game plays a turn, so the time counts from the end of it.
    if (!said || undirected) return;
    const timer = setTimeout(() => setResult(null), RESULT_MS);
    return () => clearTimeout(timer);
  }, [said, undirected, setResult]);
}
