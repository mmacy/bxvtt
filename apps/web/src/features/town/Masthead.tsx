import { Prose, cx } from '@/ui';
import { TownScene } from './TownScene';
import styles from './Masthead.module.css';

export interface MastheadProps {
  /** The town's name, or `null` where the page column beside the stage has the name and the description. */
  townName: string | null;
  townDescription: string;
  /** A slim version for the shop and temple pages, which need the room. */
  compact: boolean;
  /** Whether it is day, from the player view, for the drawn sky. `null` draws the night. */
  daytime?: boolean | null;
}

/**
 * A drawn village, and the town's name and description where no page column beside the stage has them. In a narrow stage
 * the words are under the picture, because the sky behind them is pale by day. The top bar shows the game clock and the
 * adventure's name.
 */
export function Masthead({ townName, townDescription, compact, daytime = null }: MastheadProps) {
  return (
    <header
      className={cx(styles.masthead, compact && styles.compact, townName === null && styles.pictureOnly)}
    >
      <TownScene className={styles.scene} daytime={daytime} />
      <div className={styles.shade} aria-hidden="true" />
      <div className={styles.content}>
        {townName !== null && <h2 className={styles.name}>{townName}</h2>}
        {townName !== null && !compact && townDescription !== '' && (
          <Prose className={styles.description} text={townDescription} variant="card" />
        )}
      </div>
    </header>
  );
}
