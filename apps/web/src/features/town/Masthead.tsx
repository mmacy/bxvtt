import { TownScene } from './TownScene';
import styles from './Masthead.module.css';

export interface MastheadProps {
  townName: string;
  townDescription: string;
  adventureName: string;
  /** A slim version for the shop and temple pages, which need the room. */
  compact: boolean;
  /** Whether it is day, from the player view, for the drawn sky. `null` draws the night. */
  daytime?: boolean | null;
}

/** The town's name and description over a drawn village, with the adventure it belongs to. The top bar shows the game clock. */
export function Masthead({
  townName,
  townDescription,
  adventureName,
  compact,
  daytime = null,
}: MastheadProps) {
  return (
    <header className={compact ? `${styles.masthead} ${styles.compact}` : styles.masthead}>
      <TownScene className={styles.scene} daytime={daytime} />
      <div className={styles.shade} aria-hidden="true" />
      <div className={styles.content}>
        <p className={styles.eyebrow}>
          <span>Between delves</span>
          <span className={styles.dot} aria-hidden="true" />
          <span>{adventureName}</span>
        </p>
        <h2 className={styles.name}>{townName}</h2>
        {!compact && townDescription !== '' && <p className={styles.description}>{townDescription}</p>}
      </div>
    </header>
  );
}
