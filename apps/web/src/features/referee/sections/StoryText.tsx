/**
 * The author's text on the Quests tab: what only the referee reads under a small label, and what the players read
 * on parchment, one slip for each beat of a quest, gate, or trigger. Both draw the marks that Now and the Key use.
 */
import { PlayerTextSlip, RefereeNotesBlock } from './TextMarks';
import styles from './sections.module.css';

/**
 * An author's text for the referee under a small label, such as a trigger's "When it fires" or its "Narration
 * notes". The text clamps to `lines` with "Show more", and an empty text shows nothing, label included.
 */
export function RefereeText({
  label,
  text,
  lines = 8,
}: {
  label: string;
  text: string | null | undefined;
  lines?: number;
}) {
  if (!text || text.trim() === '') return null;
  return (
    <div className={styles.authorBlock}>
      <h5 className={styles.minorHead}>{label}</h5>
      <RefereeNotesBlock text={text} marker="none" clampLines={lines} />
    </div>
  );
}

/** One beat of text the players read, such as a quest's "Offer", with an optional caption such as its speaker. */
export interface PlayerBeat {
  label: string;
  text: string | null | undefined;
  caption?: string | null;
}

/** Each beat the author wrote on its own parchment slip under its label. With no beats written, nothing shows. */
export function PlayerBeats({ beats }: { beats: readonly PlayerBeat[] }) {
  const written = beats.filter((beat) => beat.text && beat.text.trim() !== '');
  if (written.length === 0) return null;
  return (
    <div className={styles.playerBeats}>
      {written.map((beat) => (
        <figure key={beat.label} className={styles.beat}>
          <span className={styles.beatLabel}>{beat.label}</span>
          <PlayerTextSlip text={beat.text ?? ''} clampLines={4} />
          {beat.caption && <figcaption className={styles.secondary}>{beat.caption}</figcaption>}
        </figure>
      ))}
    </div>
  );
}
