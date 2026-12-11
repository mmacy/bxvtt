/**
 * The tip beside the pointer (spec 4.4). A touch has no pointer, so after the first tap the tip is a card at the
 * stage's bottom left.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { useTextContext } from '@/app';
import type { Pointer } from './useBoardInput';
import type { TipInput } from './tip';
import { tipLines } from './tip';
import styles from './actions.module.css';

export function PointerTip({
  pointer,
  input,
}: {
  pointer: Pointer | null;
  input: Omit<TipInput, 'place' | 'touch' | 'ctx'> | null;
}) {
  const ctx = useTextContext();
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const lines =
    pointer && input ? tipLines({ ...input, place: pointer.place, touch: pointer.touch, ctx }) : [];
  const point = pointer?.point ?? null;
  const touch = pointer?.touch ?? false;
  const text = lines.join('\n');
  useLayoutEffect(() => {
    const element = ref.current;
    const stage = element?.parentElement;
    if (!element || !stage || !point || touch) return;
    let left = point[0] + 16;
    let top = point[1] + 18;
    if (left + element.offsetWidth > stage.clientWidth - 6) left = point[0] - element.offsetWidth - 12;
    if (top + element.offsetHeight > stage.clientHeight - 6) top = point[1] - element.offsetHeight - 12;
    setPlace({ left: Math.max(6, left), top: Math.max(6, top) });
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
          {line}
        </span>
      ))}
    </div>
  );
}
