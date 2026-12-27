/**
 * Whether the order strip shows where a member went after **Act last**. The strip scrolls when it has no room for every
 * place: sideways on a phone, where it is one line, and up and down beside the dock, where it shows a few lines. The line
 * above the action bar then says whom the member follows.
 */
import type { TacticalView } from '@bxvtt/shared/bxapi';
import { useEffect, type RefObject } from 'react';
import { useActionLine } from '@/app';
import { useTacticalUi } from './state';

/** How long the line says the result, as long as an info toast stays. */
const RESULT_MS = 5000;

/** Where the strip's own scroll goes, on the axis that it scrolls on. */
export type ScrollTarget = { left: number } | { top: number };

/** Whether the strip shows the whole of a member's place once it has scrolled to where it goes. */
function showsPlace(strip: HTMLElement, memberId: string, target: ScrollTarget | null): boolean {
  const place = strip.querySelector(`[data-place="${memberId}"]`)?.getBoundingClientRect();
  if (place === undefined) return true;
  const box = strip.getBoundingClientRect();
  const label = strip.querySelector<HTMLElement>('[data-strip-label]')?.offsetWidth ?? 0;
  // A pixel is the rounding of the two scrolls.
  const within = (start: number, size: number, scroll: number, room: number, whole: number, over = 0) => {
    if (whole <= room) return true;
    const at = Math.min(scroll, whole - room);
    return start >= at + over - 1 && start + size <= at + room + 1;
  };
  const left = target !== null && 'left' in target ? target.left : strip.scrollLeft;
  const top = target !== null && 'top' in target ? target.top : strip.scrollTop;
  return (
    // The label stays over the strip's left edge.
    within(
      strip.scrollLeft + place.left - box.left,
      place.width,
      left,
      strip.clientWidth,
      strip.scrollWidth,
      label,
    ) &&
    within(strip.scrollTop + place.top - box.top, place.height, top, strip.clientHeight, strip.scrollHeight)
  );
}

/**
 * Has the line above the action bar say what **Act last** did, for {@link RESULT_MS} or until the next command, when the
 * strip doesn't show the member's whole new place. It waits for the strip to show the new order.
 *
 * @param targetOf - Where the strip's own scroll goes, or `null` when it stays where it is.
 */
export function useDelayResult(
  strip: RefObject<HTMLElement | null>,
  view: TacticalView,
  targetOf: (strip: HTMLElement) => ScrollTarget | null,
): void {
  const result = useTacticalUi((s) => s.result);
  const setResult = useTacticalUi((s) => s.setResult);
  const sayResult = useTacticalUi((s) => s.sayResult);
  const memberId = result?.memberId ?? null;
  const said = result?.said === true;
  const text = said ? result.text : null;
  const there = memberId !== null && view.round_open && view.delayed.includes(memberId);
  useEffect(() => {
    if (memberId === null) return;
    // The round is over, or a save from before the delay is back.
    if (said && !there) setResult(null);
    if (said || !there || strip.current === null) return;
    if (showsPlace(strip.current, memberId, targetOf(strip.current))) setResult(null);
    else sayResult();
  }, [strip, targetOf, memberId, said, there, setResult, sayResult]);
  useEffect(() => {
    if (text === null) return;
    const line = useActionLine.getState();
    line.setNotice(text, { kept: true, spoken: true });
    const { noticeCount } = useActionLine.getState();
    const timer = setTimeout(() => setResult(null), RESULT_MS);
    return () => {
      clearTimeout(timer);
      // Another notice may have taken the line meanwhile, and it stays.
      if (useActionLine.getState().noticeCount === noticeCount) line.setNotice(null);
    };
  }, [text, setResult]);
}
