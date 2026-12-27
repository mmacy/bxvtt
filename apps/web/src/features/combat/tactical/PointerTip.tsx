/**
 * The tip beside the pointer (spec 4.4). A touch has no pointer, so after the first tap the tip is a card at the
 * stage's bottom left.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { useTextContext } from '@/app';
import type { Pointer } from './useBoardInput';
import type { TipInput } from './tip';
import { numberedParts, tipLines } from './tip';
import styles from './actions.module.css';

/** A length that the tip's style gives as a custom property, in pixels. */
function measure(css: CSSStyleDeclaration, name: string): number {
  const value = Number.parseFloat(css.getPropertyValue(name));
  return Number.isFinite(value) ? value : 0;
}

export function PointerTip({
  pointer,
  input,
}: {
  pointer: Pointer | null;
  input: Omit<TipInput, 'place' | 'touch' | 'keyboard' | 'ctx'> | null;
}) {
  const ctx = useTextContext();
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const lines =
    pointer && input
      ? tipLines({
          ...input,
          place: pointer.place,
          touch: pointer.touch,
          keyboard: pointer.fromCursor === true,
          ctx,
        })
      : [];
  const point = pointer?.point ?? null;
  const touch = pointer?.touch ?? false;
  const text = lines.join('\n');
  useLayoutEffect(() => {
    const element = ref.current;
    const stage = element?.parentElement;
    if (!element || !stage || !point || touch) return;
    // The offsets are the tip's own tokens, so the placement has no pixel of its own.
    const css = getComputedStyle(element);
    const gap = measure(css, '--tip-gap');
    const flip = measure(css, '--tip-flip');
    const edge = measure(css, '--tip-edge');
    let left = point[0] + gap;
    let top = point[1] + gap;
    if (left + element.offsetWidth > stage.clientWidth - edge) left = point[0] - element.offsetWidth - flip;
    // The battle sheet covers the stage's foot on a narrow screen.
    const foot = stage.clientHeight - measure(css, '--covered-bottom');
    if (top + element.offsetHeight > foot - edge) top = point[1] - element.offsetHeight - flip;
    setPlace({ left: Math.max(edge, left), top: Math.max(edge, top) });
  }, [point, touch, text]);
  if (lines.length === 0) return null;
  const style = touch || !place ? undefined : place;
  return (
    <div
      ref={ref}
      className={[styles.tip, touch ? styles.tipTouch : ''].filter(Boolean).join(' ')}
      style={style ?? (touch ? undefined : { visibility: 'hidden', left: 0, top: 0 })}
      data-testid="pointer-tip"
    >
      {lines.map((line, index) => (
        <span key={`${index}:${line}`} className={index === 0 ? styles.tipFirst : styles.tipLine}>
          {numberedParts(line).map((part, at) =>
            at % 2 === 1 ? (
              <span key={at} className={styles.tipTogether}>
                {part}
              </span>
            ) : (
              part
            ),
          )}
        </span>
      ))}
    </div>
  );
}
