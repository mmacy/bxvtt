import { cx } from '../lib/cx';
import { Accordion } from './Accordion';
import styles from './FullMessage.module.css';

export interface FullMessageProps {
  /** The text the section shows when it opens, such as the game service's own message about a file it refused. */
  message: string;
  className?: string;
}

/**
 * Detail that the reader opens on purpose, under a "Full message" section that starts closed, inside a `Banner`
 * that already states the cause. The title is no larger than the banner's own, so the banner stays the higher level.
 */
export function FullMessage({ message, className }: FullMessageProps) {
  return (
    <Accordion
      className={cx(styles.root, className)}
      items={[
        {
          value: 'full-message',
          title: 'Full message',
          content: <p className={styles.text}>{message}</p>,
        },
      ]}
    />
  );
}
