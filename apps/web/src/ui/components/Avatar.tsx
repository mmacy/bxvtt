import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { colorIdForName, initialsForName } from '../lib/identity';
import { cx } from '../lib/cx';
import { isPlayerColorId, playerColorHex } from '../tokens';
import { Icon } from '../icons/Icon';
import styles from './Avatar.module.css';

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg';
export type Presence = 'online' | 'away' | 'offline';

export interface AvatarProps {
  /** The user's display name. Supplies the initials and the accessible name. */
  name: string;
  /** A player color id, such as "azurite", or any CSS color. Defaults to a color derived from the name. */
  color?: string;
  size?: AvatarSize;
  presence?: Presence;
  /** Marks the user as a referee with a small whistle. */
  referee?: boolean;
  /** Hides the avatar from assistive technology when a visible name sits next to it. */
  decorative?: boolean;
  className?: string;
}

/** Resolves a player color id or CSS color to a CSS color value. */
export function resolveColor(color: string | undefined, name: string): string {
  if (!color) return playerColorHex(colorIdForName(name));
  return isPlayerColorId(color) ? playerColorHex(color) : color;
}

const presenceLabel: Record<Presence, string> = { online: 'online', away: 'away', offline: 'offline' };

/** A user at the table: initials on their chosen color. For characters and monsters, use TokenPortrait. */
export function Avatar({
  name,
  color,
  size = 'md',
  presence,
  referee = false,
  decorative = false,
  className,
}: AvatarProps) {
  const fill = resolveColor(color, name);
  const label = [name, referee ? 'referee' : null, presence ? presenceLabel[presence] : null]
    .filter(Boolean)
    .join(', ');
  return (
    <span
      className={cx(styles.avatar, styles[size], presence === 'offline' && styles.offline, className)}
      style={{ '--avatar-color': fill } as CSSProperties}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative || undefined}
      title={decorative ? undefined : label}
    >
      <span className={styles.initials} aria-hidden="true">
        {initialsForName(name)}
      </span>
      {presence && <span className={cx(styles.presence, styles[presence])} aria-hidden="true" />}
      {referee && (
        <span className={styles.referee} aria-hidden="true">
          <Icon name="referee" size={10} strokeWidth={2} />
        </span>
      )}
    </span>
  );
}

export interface AvatarStackProps {
  /** The group's accessible name. Defaults to how many people are at the table. */
  label?: string;
  users: Array<Pick<AvatarProps, 'name' | 'color' | 'presence' | 'referee'> & { id: string }>;
  /** Most avatars to show before "+N". Defaults to 5. */
  max?: number;
  size?: AvatarSize;
  /**
   * Shows fewer avatars when the row around the stack is too narrow, and counts the people it leaves out. The stack
   * never takes less room than the count. Pass it for a stack in a flex row that has to keep its other controls.
   */
  fit?: boolean;
  className?: string;
}

/** An avatar's width and the gap between two, in pixels, as in Avatar.module.css. */
const STACK_WIDTH: Record<AvatarSize, number> = { xs: 20, sm: 26, md: 32, lg: 44 };
const STACK_GAP = 4;

/** The width of a number of avatars in a stack, in pixels. */
function stackWidth(count: number, size: AvatarSize): number {
  return count * STACK_WIDTH[size] + Math.max(0, count - 1) * STACK_GAP;
}

/**
 * How many people a stack shows in a width. When it can't show everyone, the count of the rest takes one place.
 *
 * @param total - The number of people.
 * @param max - The most avatars to show.
 * @param width - The room for the stack, in pixels.
 * @param size - The size of an avatar.
 */
export function avatarsThatFit(total: number, max: number, width: number, size: AvatarSize): number {
  const most = Math.min(total, max);
  if (stackWidth(most + (total > most ? 1 : 0), size) <= width) return most;
  const places = Math.floor((width + STACK_GAP) / (STACK_WIDTH[size] + STACK_GAP));
  return Math.max(0, Math.min(most, places - 1));
}

/** The people at the table, with a count for the rest. */
export function AvatarStack({
  users,
  label,
  max = 5,
  size = 'sm',
  fit = false,
  className,
}: AvatarStackProps) {
  const stack = useRef<HTMLSpanElement>(null);
  const [room, setRoom] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = stack.current;
    if (!fit || element === null) return undefined;
    // The stack asks for the width of everyone and the row shrinks it, so its width is the room it has. It asks with
    // `width`, because a parent that fits its content leaves `flex-basis` out of the sum.
    const measure = () => setRoom(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [fit]);
  const most = Math.min(users.length, max);
  const wanted = stackWidth(most + (users.length > most ? 1 : 0), size);
  const count = fit && room !== null && room > 0 ? avatarsThatFit(users.length, max, room, size) : most;
  const shown = users.slice(0, count);
  const left = users.slice(count);
  const rest = left.length;
  // Nobody opens a list to learn that someone is away.
  const away = left.filter((user) => user.presence === 'away').length;
  return (
    <span
      ref={stack}
      className={cx(styles.stack, fit && styles.fit, className)}
      style={fit ? { width: wanted, minWidth: STACK_WIDTH[size] } : undefined}
      role="group"
      aria-label={label ?? `${users.length} at the table`}
    >
      {shown.map((user) => (
        <Avatar key={user.id} {...user} size={size} className={styles.stacked} />
      ))}
      {rest > 0 && (
        <span
          className={cx(styles.avatar, styles[size], styles.more, styles.stacked)}
          aria-label={`${count === 0 ? `${rest} people` : `${rest} more`}${away === 0 ? '' : `, ${away} away`}`}
          title={left
            .map((user) => (user.presence === 'away' ? `${user.name} (${presenceLabel.away})` : user.name))
            .join(', ')}
          role="img"
        >
          <span className={styles.initials}>{count === 0 ? rest : `+${rest}`}</span>
          {away > 0 && <span className={cx(styles.presence, styles.away)} aria-hidden="true" />}
        </span>
      )}
    </span>
  );
}
