/**
 * The pieces the referee panel builds its story text from: a sentence in parts with each flag key and value in a
 * `Literal`, an author's text that clamps with "Show more", and the "Players read" block.
 */
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cx, LinkButton, Literal } from '@/ui';
import type { Rich } from '../model/describe';
import styles from './sections.module.css';

/**
 * A referee sentence with each flag key and value in a `Literal`. With `onFlag`, each key is a link that opens the
 * flag's row in the Story tab.
 */
export function RichText({ parts, onFlag }: { parts: Rich; onFlag?: (key: string) => void }) {
  return (
    <>
      {parts.map((part, index) => {
        if (typeof part === 'string') return <Fragment key={index}>{part}</Fragment>;
        if ('flag' in part) {
          const key = part.flag;
          return (
            <Literal key={index} onClick={onFlag ? () => onFlag(key) : undefined}>
              {key}
            </Literal>
          );
        }
        return (
          <Fragment key={index}>
            {String(part.value) !== '' && <Literal>{String(part.value)}</Literal>}
            {part.note && <span className={styles.valueNote}> {part.note}</span>}
          </Fragment>
        );
      })}
    </>
  );
}

const CLAMP_CLASS = { 4: styles.clamp4, 8: styles.clamp8 } as const;

/**
 * An author's text that shows at most `lines` lines, with a "Show more" link when it's longer. Text that fits shows
 * no link. Line breaks the author wrote stay.
 */
export function ClampedText({
  lines,
  className,
  children,
}: {
  lines: 4 | 8;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || expanded) return;
    setOverflows(element.scrollHeight > element.clientHeight + 1);
  }, [children, lines, expanded]);

  useEffect(() => {
    const element = ref.current;
    if (!element || expanded || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setOverflows(element.scrollHeight > element.clientHeight + 1));
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded]);

  return (
    <>
      {/* The box holds the padding and the background, and the text inside it holds the clamp, so no half line shows under the last one. */}
      <div className={className}>
        <p ref={ref} id={id} className={cx(styles.clampText, !expanded && CLAMP_CLASS[lines])}>
          {children}
        </p>
      </div>
      {(overflows || expanded) && (
        <LinkButton
          className={styles.clampToggle}
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Collapse' : 'Show more'}
        </LinkButton>
      )}
    </>
  );
}

/** An author's text for the referee, such as a trigger's "When it fires" or a "Guidance", in the sunken box. */
export function RefereeText({
  label,
  text,
  lines = 8,
}: {
  label: string;
  text: string | null | undefined;
  lines?: 4 | 8;
}) {
  if (!text || text.trim() === '') return null;
  return (
    <div className={styles.authorBlock}>
      <h5 className={styles.minorHead}>{label}</h5>
      <ClampedText lines={lines} className={styles.guidance}>
        {text}
      </ClampedText>
    </div>
  );
}

/** One beat of text the players read, such as a quest's "Offer", with an optional caption such as its speaker. */
export interface PlayerBeat {
  label: string;
  text: string | null | undefined;
  caption?: string | null;
}

/** "Players read", then each beat the author wrote. With no beats written, nothing shows. */
export function PlayersRead({ beats }: { beats: readonly PlayerBeat[] }) {
  const written = beats.filter((beat) => beat.text && beat.text.trim() !== '');
  if (written.length === 0) return null;
  return (
    <div className={styles.playersRead}>
      <span className={styles.playersReadLabel}>Players read</span>
      {written.map((beat) => (
        <figure key={beat.label} className={styles.beat}>
          <span className={styles.beatLabel}>{beat.label}</span>
          <ClampedText lines={4} className={styles.quote}>
            {beat.text}
          </ClampedText>
          {beat.caption && <figcaption className={styles.secondary}>{beat.caption}</figcaption>}
        </figure>
      ))}
    </div>
  );
}
