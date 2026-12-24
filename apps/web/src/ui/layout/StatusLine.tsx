import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { Icon, type IconName } from '../icons/Icon';
import { cx } from '../lib/cx';
import { useScrolls } from '../lib/hooks';
import styles from './StatusLine.module.css';

export interface StatusLineAction {
  /** The button's text, such as "Stop". */
  label: string;
  onClick: () => void;
  loading?: boolean;
}

interface StatusLineBase {
  /** One sentence, such as "Cy opened the north door." Leave it out to empty the line. */
  children?: ReactNode;
  /** A name before the sentence, with a colon after it, for a message or a line that doesn't name its person. */
  label?: string;
  action?: StatusLineAction;
  /**
   * Whether a screen reader hears each new sentence. Defaults to `none`, for a hint that follows the pointer or a line
   * that the story says too. Pass `status` for a refusal. It can change with the sentence. Keep the line mounted while
   * it's empty, because a screen reader hears only changes to a line that is already on the page.
   */
  announce?: 'status' | 'none';
  /** Shows a long sentence to its end and not only two lines of it. Past a part of the window, the line scrolls. */
  whole?: boolean;
  className?: string;
}

/** The line starts with a person's avatar or an icon, not both. */
export type StatusLineProps = StatusLineBase &
  (
    | {
        /** The friend that the sentence is about. */
        person?: {
          name: string;
          /** The person's color, as `Avatar` takes it. */
          color?: string;
        };
        icon?: never;
      }
    | { icon?: IconName; person?: never }
  );

/**
 * The line beside the party's actions: a hint, a walk with **Stop**, a refusal, or what a friend just did. Pass it as
 * the `status` of an `ActionBar`. A long sentence wraps to two lines and then ends in an ellipsis, unless `whole` is set.
 * When the button goes after a press or while it has focus, focus goes to the line, so the next Tab starts there.
 */
export function StatusLine({
  children,
  label,
  person,
  icon,
  action,
  announce = 'none',
  whole = false,
  className,
}: StatusLineProps) {
  const empty = children === undefined || children === null || children === '';
  const spoken = !empty && announce === 'status';
  const line = useRef<HTMLDivElement>(null);
  const scrolls = useScrolls(line);
  /** Whether the person pressed the button or is on it. A button that leaves the page sends no blur event. */
  const held = useRef(false);
  const hasAction = !empty && action !== undefined;
  useLayoutEffect(() => {
    if (!held.current) return;
    held.current = false;
    if (document.activeElement === document.body) line.current?.focus();
  }, [hasAction]);
  const sentence = (
    <>
      {label && <strong className={styles.label}>{label}: </strong>}
      {children}
    </>
  );
  return (
    <div
      ref={line}
      // Only a whole sentence scrolls. The keyboard then reaches the line to scroll it.
      tabIndex={whole && scrolls ? 0 : -1}
      className={cx(styles.line, className)}
      data-status-line=""
      data-empty={empty ? '' : undefined}
      data-whole={whole && !empty ? '' : undefined}
    >
      {!empty &&
        (person ? (
          <Avatar name={person.name} color={person.color} size="xs" decorative />
        ) : (
          icon && <Icon name={icon} size={16} className={styles.icon} />
        ))}
      {/* The live region is always here, so a refusal that takes the place of a hint is a change to it. */}
      <p className={cx(styles.text, !spoken && styles.silent)} role="status">
        {spoken && sentence}
      </p>
      {!empty && !spoken && <p className={styles.text}>{sentence}</p>}
      {!empty && action && (
        <Button
          size="sm"
          loading={action.loading}
          className={styles.action}
          onFocus={() => {
            held.current = true;
          }}
          onBlur={(event) => {
            // The button keeps focus while the person is in another window.
            held.current = document.activeElement === event.currentTarget;
          }}
          onClick={() => {
            held.current = true;
            action.onClick();
          }}
        >
          {action.label}
        </Button>
      )}
    </div>
  );
}
