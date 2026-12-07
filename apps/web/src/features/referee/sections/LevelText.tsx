/**
 * A level's text for the referee, as the level blocks on Now and in the Key show it: the level's notes, or, for a
 * level with no notes, its narration notes under their own label. Adventures written before levels had notes keep
 * their only level text in `guidance`, so it shows in the notes' place.
 */
import { SectionLabel } from '@/ui';
import type { LevelSpec } from '../model/adventure';
import { RefereeNotesBlock } from './TextMarks';
import styles from './sections.module.css';

/**
 * The text a level block shows: the level's `referee_notes`, or its `guidance` when it has no notes. Text that is
 * only whitespace counts as none, and a save made before levels had notes can lack them.
 *
 * @param level - The level from the adventure.
 * @returns The text and which field it came from, or `null` when the level has neither.
 */
export function levelNotes(level: LevelSpec): { kind: 'notes' | 'narration'; text: string } | null {
  const notes = level.referee_notes ?? '';
  if (notes.trim() !== '') return { kind: 'notes', text: notes };
  const guidance = level.guidance ?? '';
  return guidance.trim() !== '' ? { kind: 'narration', text: guidance } : null;
}

/**
 * The level's notes in the notes block with no marker, because the level's name heads the block, or its narration
 * notes under "Narration notes", an `h4` under the level's `h3` on Now and in the Key. Renders nothing for a level with
 * neither.
 */
export function LevelText({
  level,
  clampLines,
  expanded,
  onExpandedChange,
}: {
  level: LevelSpec;
  /** Clamps the text to this many lines, with "Show more". */
  clampLines?: number;
  /** Whether a clamped text is open, when the caller remembers it. */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
}) {
  const notes = levelNotes(level);
  if (notes === null) return null;
  const block = (
    <RefereeNotesBlock
      text={notes.text}
      marker="none"
      clampLines={clampLines}
      expanded={expanded}
      onExpandedChange={onExpandedChange}
    />
  );
  if (notes.kind === 'notes') return block;
  return (
    <section aria-label="Narration notes" className={styles.narration}>
      <SectionLabel level={4}>Narration notes</SectionLabel>
      {block}
    </section>
  );
}
