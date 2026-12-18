import { Icon, Parchment, Prose, cx } from '@/ui';
import styles from './JournalHandout.module.css';

export interface JournalHandoutProps {
  /** The entry's text, as bxapi's `journal_entry_added` event states it. */
  text: string;
  /** Who speaks the entry, or `null`. */
  speaker: string | null;
  /** A note after the label, such as the time the feed says the entry was written. */
  detail?: string;
  /** Words to mark in the text, for a search. */
  highlight?: string;
  className?: string;
}

/**
 * One journal entry as a handout on a scrap of paper: the label row (the journal icon, "Journal", and the speaker
 * when the entry has one) above the entry's text. The feed, the journal note at the top of the stage, and a fight's
 * summary all show an entry with it, so an entry looks the same wherever it shows.
 */
export function JournalHandout({ text, speaker, detail, highlight, className }: JournalHandoutProps) {
  const who = speaker?.trim() ?? '';
  return (
    <Parchment variant="plain" className={cx(styles.handout, className)}>
      <p className={styles.label}>
        <Icon name="journal" size={12} />
        <span className={styles.kind}>Journal</span>
        {who !== '' && <span className={styles.speaker}>From {who}</span>}
        {detail !== undefined && <span>{detail}</span>}
      </p>
      <Prose text={text} variant="feed" highlight={highlight} />
    </Parchment>
  );
}
