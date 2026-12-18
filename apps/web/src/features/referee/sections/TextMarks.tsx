/**
 * The two marks the referee's screens put on an author's text: the parchment slip for what the players read, and the
 * notes block for what only the referee reads. Each has one look everywhere it shows, so the referee can tell the
 * two apart at a glance.
 */
import { Fragment, useMemo, type ReactNode } from 'react';
import { cx, findTerms, Icon, Mark, Parchment, Prose, type ProseVariant } from '@/ui';
import styles from './TextMarks.module.css';

/** The terms of a find, or none while the field is empty. */
export type FindTerms = readonly string[] | undefined;

/**
 * What the players read, such as a room's or a feature's description, on a plain parchment slip in the players' face.
 * The slip is a group named "Players read" with no visible heading. An empty or whitespace-only text shows nothing.
 */
export function PlayerTextSlip({
  text,
  variant = 'dock',
  clampLines,
  expanded,
  onExpandedChange,
  highlight,
  currentMatch,
  className,
}: {
  text: string;
  variant?: ProseVariant;
  /** Clamps the text to this many lines, with "Show more". */
  clampLines?: number;
  /** Whether a clamped text is open, when the caller remembers it. */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  highlight?: FindTerms;
  /** The index of the match to mark as the current one, among this text's matches. */
  currentMatch?: number;
  className?: string;
}) {
  if (text.trim() === '') return null;
  return (
    <Parchment variant="plain" role="group" aria-label="Players read" className={cx(styles.slip, className)}>
      <Prose
        text={text}
        variant={variant}
        voice="read-aloud"
        clampLines={clampLines}
        expanded={expanded}
        onExpandedChange={onExpandedChange}
        highlight={highlight}
        currentMatch={currentMatch}
      />
    </Parchment>
  );
}

/**
 * How the notes block names itself: a heading at the given level, under the heading of the thing it describes; a
 * label on a group, inside a feature, whose own label is the heading; or nothing, where a heading above already
 * names what the notes belong to, such as a level's name.
 */
export type NotesMarker = { heading: 3 | 4 | 5 | 6 } | 'label' | 'none';

/**
 * What only the referee reads, such as a room's or a feature's `referee_notes`: the whistle and "Referee notes", then
 * the text in the interface face beside a rule in the referee's colour. An empty or whitespace-only text shows
 * nothing.
 */
export function RefereeNotesBlock({
  text,
  marker,
  variant = 'dock',
  clampLines,
  expanded,
  onExpandedChange,
  highlight,
  currentMatch,
  className,
}: {
  text: string;
  marker: NotesMarker;
  variant?: ProseVariant;
  /** Clamps the text to this many lines, with "Show more". */
  clampLines?: number;
  /** Whether a clamped text is open, when the caller remembers it. */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  highlight?: FindTerms;
  /** The index of the match to mark as the current one, among this text's matches. */
  currentMatch?: number;
  className?: string;
}) {
  if (text.trim() === '') return null;
  const body = (
    <div className={styles.notesBody}>
      <Prose
        text={text}
        variant={variant}
        voice="notes"
        clampLines={clampLines}
        expanded={expanded}
        onExpandedChange={onExpandedChange}
        highlight={highlight}
        currentMatch={currentMatch}
      />
    </div>
  );
  const label = (
    <>
      <Icon name="referee" size={14} />
      Referee notes
    </>
  );
  if (marker === 'none') return <div className={cx(styles.notes, className)}>{body}</div>;
  if (marker === 'label') {
    return (
      <div role="group" aria-label="Referee notes" className={cx(styles.notes, className)}>
        <p className={styles.marker}>{label}</p>
        {body}
      </div>
    );
  }
  const Heading = `h${marker.heading}` as const;
  return (
    <section aria-label="Referee notes" className={cx(styles.notes, className)}>
      <Heading className={styles.marker}>{label}</Heading>
      {body}
    </section>
  );
}

/**
 * A short line of the referee's interface, such as a room's name, with each match of a find in the kit's `Mark`. It
 * uses the kit's matcher, so a room that the find lists shows the same marks in its name as in its text. With
 * `currentMatch`, that match is marked as the current one, as the kit's `Prose` marks it.
 */
export function MarkedText({
  text,
  highlight,
  currentMatch,
}: {
  text: string;
  highlight?: FindTerms;
  /** The index of the match to mark as the current one, among this text's matches. */
  currentMatch?: number;
}) {
  const matches = useMemo(
    () => (highlight === undefined ? [] : findTerms(text, highlight)),
    [text, highlight],
  );
  if (matches.length === 0) return <>{text}</>;
  const pieces: ReactNode[] = [];
  let at = 0;
  matches.forEach((match, index) => {
    if (match.start > at) pieces.push(<Fragment key={`t${index}`}>{text.slice(at, match.start)}</Fragment>);
    pieces.push(
      <Mark key={`m${index}`} current={index === currentMatch}>
        {text.slice(match.start, match.end)}
      </Mark>,
    );
    at = match.end;
  });
  if (at < text.length) pieces.push(<Fragment key="rest">{text.slice(at)}</Fragment>);
  return <>{pieces}</>;
}
