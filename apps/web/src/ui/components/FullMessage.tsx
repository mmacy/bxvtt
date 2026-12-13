import { cx } from '../lib/cx';
import { Accordion } from './Accordion';
import styles from './FullMessage.module.css';

export interface FullMessageProps {
  /** The text the section shows when it opens, such as the game service's own message about a file it refused. */
  message: string;
  /**
   * Whether the section starts open, for a banner whose message is the only detail it has, such as a refused file
   * with no list of problems. It starts closed by default.
   */
  defaultOpen?: boolean;
  /** The section's title, which says what opening it shows. Defaults to "Full message". */
  title?: string;
  className?: string;
}

/**
 * Detail that the reader opens on purpose, under a "Full message" section or a `title` that names what it lists,
 * inside a `Banner` that already states the cause. The message keeps its line breaks and spaces. The title is no larger than the banner's own, so the banner
 * stays the higher level.
 */
export function FullMessage({
  message,
  defaultOpen = false,
  title = 'Full message',
  className,
}: FullMessageProps) {
  return (
    <Accordion
      className={cx(styles.root, className)}
      defaultValue={defaultOpen ? 'full-message' : undefined}
      items={[
        {
          value: 'full-message',
          title,
          content: <p className={styles.text}>{message}</p>,
        },
      ]}
    />
  );
}
