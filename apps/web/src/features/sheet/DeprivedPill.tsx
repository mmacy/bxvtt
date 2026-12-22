import { joinList } from '@bxvtt/shared/text';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Badge, Tooltip } from '@/ui';
import type { DeprivedGroup } from './deprivation';
import styles from './party.module.css';

/**
 * One pill for everyone who has gone without the same things for the same time. It names one or two people, and counts
 * three or more, or two whose names don't fit on its line. A pill that counts lists the names in its tooltip.
 */
export function DeprivedPill({ group: { names, state } }: { group: DeprivedGroup }) {
  const line = useRef<HTMLSpanElement>(null);
  const full = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(true);
  const named = `${joinList(names)}: ${state}`;
  const pair = names.length === 2;
  useLayoutEffect(() => {
    const room = line.current?.parentElement;
    const text = full.current;
    if (!pair || !room || text === null) return;
    const measure = () => setFits(text.offsetWidth <= room.clientWidth);
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(room);
    return () => observer.disconnect();
  }, [pair, named]);
  const counts = names.length > 2 || (pair && !fits);
  return (
    <span ref={line} className={styles.pillLine}>
      {pair && (
        <span ref={full} className={styles.pillMeasure} aria-hidden="true">
          <Badge tone="warning">{named}</Badge>
        </span>
      )}
      {counts ? (
        <CountedPill names={joinList(names)}>{`${names.length} people: ${state}`}</CountedPill>
      ) : (
        <Badge tone="warning">{named}</Badge>
      )}
    </span>
  );
}

/** A pill that counts people. Its tooltip lists them on hover, on focus, and on a tap, which a tooltip alone ignores. */
function CountedPill({ names, children }: { names: string; children: string }) {
  const [open, setOpen] = useState(false);
  const namesId = useId();
  return (
    <>
      <Tooltip content={names} describe={false} aria-describedby={namesId} open={open} onOpenChange={setOpen}>
        <button
          type="button"
          className={styles.pillCount}
          onClick={(event) => {
            // The tooltip closes on a press unless the press is prevented.
            event.preventDefault();
            setOpen(true);
          }}
        >
          <Badge tone="warning">{children}</Badge>
        </button>
      </Tooltip>
      <span id={namesId} hidden>
        {names}
      </span>
    </>
  );
}
