import { Fragment, type ReactNode } from 'react';
import { Icon, Mark, Parchment, Prose, cx, findQuery } from '@/ui';
import styles from './JournalHandout.module.css';

export interface JournalHandoutProps {
  /** The entry's text, as bxapi's `journal_entry_added` event states it. */
  text: string;
  /** Who speaks the entry, or `null`. */
  speaker: string | null;
  /** A note after the label, such as the time the feed says the entry was written. */
  detail?: string;
  /** The game time of the entry, for the story of a person alone, where no heading over the entry shows it. */
  time?: ReactNode;
  /** Words to mark in the speaker and the text, for a search. */
  highlight?: string;
  className?: string;
}

/**
 * One journal entry as a handout on a scrap of paper: the label row (the journal icon, "Journal", and the speaker
 * when the entry has one) above the entry's text. The feed, the journal note at the top of the stage, and a fight's
 * summary all show an entry with it, so an entry looks the same wherever it shows.
 */
export function JournalHandout({ text, speaker, detail, time, highlight, className }: JournalHandoutProps) {
  const who = speaker?.trim() ?? '';
  return (
    <Parchment variant="plain" className={cx(styles.handout, className)}>
      <p className={styles.label}>
        <Icon name="journal" size={12} />
        <span className={styles.kind}>Journal</span>
        {who !== '' && (
          <span className={styles.speaker}>
            From <Marked text={who} query={highlight} />
          </span>
        )}
        {detail !== undefined && <span>{detail}</span>}
        {time}
      </p>
      <Prose text={text} variant="feed" highlight={highlight} />
    </Parchment>
  );
}

/** A short text with each match of a search in the kit's `Mark`, found by the matcher `Prose` uses. */
function Marked({ text, query }: { text: string; query: string | undefined }) {
  const matches = query === undefined || query.trim() === '' ? [] : findQuery(text, query);
  if (matches.length === 0) return <>{text}</>;
  const pieces: ReactNode[] = [];
  let at = 0;
  matches.forEach((match, index) => {
    if (match.start > at) pieces.push(<Fragment key={`t${index}`}>{text.slice(at, match.start)}</Fragment>);
    pieces.push(<Mark key={`m${index}`}>{text.slice(match.start, match.end)}</Mark>);
    at = match.end;
  });
  if (at < text.length) pieces.push(<Fragment key="end">{text.slice(at)}</Fragment>);
  return <>{pieces}</>;
}
