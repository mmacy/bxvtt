import { Accordion } from '@/ui';
import styles from './lobby.module.css';

/**
 * The game service's own message about a file it refused, under a "Full message" section that starts closed. The
 * banner above it says who fixes the file, and the person who fixes it opens this for the field at fault.
 *
 * @param message - The problem's `engine_detail`.
 */
export function FullMessage({ message }: { message: string }) {
  return (
    <Accordion
      className={styles.fullMessage}
      items={[
        {
          value: 'full-message',
          title: 'Full message',
          content: <p className={styles.fullMessageText}>{message}</p>,
        },
      ]}
    />
  );
}
