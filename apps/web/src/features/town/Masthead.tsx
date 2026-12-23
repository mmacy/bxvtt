import { cx } from '@/ui';
import { TownScene } from './TownScene';
import styles from './Masthead.module.css';

export interface MastheadProps {
  /** The town's name, or `null` where the page column beside the stage has the name and the description. */
  townName: string | null;
  townDescription: string;
  adventureName: string;
  /** A slim version for the shop and temple pages, which need the room. */
  compact: boolean;
  /** Whether it is day, from the player view, for the drawn sky. `null` draws the night. */
  daytime?: boolean | null;
}

/**
 * A drawn village with the adventure's name over it, and the town's name and description where no page column beside the
 * stage has them. The top bar shows the game clock.
 */
export function Masthead({
  townName,
  townDescription,
  adventureName,
  compact,
  daytime = null,
}: MastheadProps) {
  return (
    <header
      className={cx(styles.masthead, compact && styles.compact, townName === null && styles.pictureOnly)}
    >
      <TownScene className={styles.scene} daytime={daytime} />
      <div className={styles.shade} aria-hidden="true" />
      <div className={styles.content}>
        <p className={styles.eyebrow}>{adventureName}</p>
        {townName !== null && <h2 className={styles.name}>{townName}</h2>}
        {townName !== null && !compact && townDescription !== '' && (
          <p className={styles.description}>{townDescription}</p>
        )}
      </div>
    </header>
  );
}
