import { cx } from '../lib/cx';
import { Avatar } from './Avatar';
import { Badge } from './Badge';
import styles from './PlayerChip.module.css';

export interface PlayerChipProps {
  /** The player's name, which also gives the avatar its initials. */
  name: string;
  /** The player's color, as `Avatar` takes it. */
  color?: string;
  /** Text in place of the name, such as "You" on a person's own rows. The avatar keeps the name's initials. */
  label?: string;
  /** The badge's text while the player is away, such as "Away". Leave it out for someone who is here. */
  away?: string;
  className?: string;
}

/** Who plays a character, on the character's row: a small avatar, the player's name, and a badge while they're away. */
export function PlayerChip({ name, color, label, away, className }: PlayerChipProps) {
  return (
    <span className={cx(styles.chip, className)}>
      <Avatar name={name} color={color} size="xs" decorative />
      <span className={styles.name}>{label ?? name}</span>
      {away && <Badge tone="warning">{away}</Badge>}
    </span>
  );
}
