import { cx } from '../lib/cx';
import { Prose } from './Prose';
import { Parchment } from './Surfaces';
import styles from './ArrivalSheet.module.css';

/** A place the players reach for the first time, with the text they read there. */
export interface ArrivalPlace {
  name: string;
  text: string;
}

export interface ArrivalSheetProps {
  /** The places, outermost first: the dungeon, then the level. A place with empty text is left out. */
  places: readonly ArrivalPlace[];
  /** Where the sheet sits: the scene panel ('card'), the feed ('feed'), or the referee's Now tab ('dock'). */
  form: 'card' | 'feed' | 'dock';
  /** The level of each place's heading, one under the heading of the surface the sheet sits on. */
  headingLevel: 3 | 4 | 5;
  /** Whether a sheet with one place prints its heading. Pass false when the element above already names the place. */
  showSingleHeading: boolean;
  /** Marks matches in each place's text, as `Prose` does. */
  highlight?: string | readonly string[];
  /** Clamps each place's text to this many lines, as `Prose` does. */
  clampLines?: number;
  /**
   * Whether the sheet is a group named "Players read". Pass false in a game with no referee, where the reader is a player.
   */
  named?: boolean;
  className?: string;
}

/**
 * The texts the players read on reaching a dungeon or a level, on one piece of paper, each under its place's name.
 * The scene panel, the feed, and the referee's Now tab all draw it, so the referee sees what the players see. With
 * two places, the first place's name is the sheet's title, and in the dock form a lone place's name is too. No
 * places with text means no sheet.
 */
export function ArrivalSheet({
  places,
  form,
  headingLevel,
  showSingleHeading,
  highlight,
  clampLines,
  named = true,
  className,
}: ArrivalSheetProps) {
  const shown = places.filter((place) => place.text.trim() !== '');
  if (shown.length === 0) return null;
  const Heading = `h${headingLevel}` as const;
  const headings = shown.length > 1 || showSingleHeading;
  // The first place's name is the sheet's title on a sheet with two places. A lone heading is a title on the Now
  // tab, where nothing above the sheet names the place, and a smaller heading under a panel title or a feed line.
  const titled = shown.length > 1 || form === 'dock';
  return (
    <Parchment
      variant={form === 'card' ? 'note' : 'plain'}
      role={named ? 'group' : undefined}
      aria-label={named ? 'Players read' : undefined}
      className={cx(styles.sheet, className)}
      data-form={form}
    >
      {shown.map((place, index) => (
        <section key={index} className={styles.place}>
          {headings && (
            <Heading className={cx(styles.heading, titled && index === 0 && styles.title)}>
              {place.name}
            </Heading>
          )}
          <Prose
            text={place.text}
            variant={form}
            voice="read-aloud"
            highlight={highlight}
            clampLines={clampLines}
          />
        </section>
      ))}
    </Parchment>
  );
}
