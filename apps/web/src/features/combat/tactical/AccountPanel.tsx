/**
 * The monsters' account at the top of the Battle tab: what the monsters did to the party in their last turns. It
 * stays until the person closes it, the monsters act again, or the next round starts.
 */
import { IconButton } from '@/ui';
import { useFrame } from './frame';
import styles from './frame.module.css';

const TITLE = 'Enemy actions';

export function MonstersAccount() {
  const account = useFrame((s) => s.account);
  const close = useFrame((s) => s.closeAccount);
  if (account === null) return null;
  return (
    <section className={styles.account} aria-label={TITLE}>
      <div className={styles.accountHead}>
        <h3 className={styles.accountTitle}>{TITLE}</h3>
        <IconButton icon="close" label="Close" size="sm" variant="ghost" onClick={close} />
      </div>
      {account.lines.map((line) => (
        <p key={line} className={styles.accountLine}>
          {line}
        </p>
      ))}
    </section>
  );
}
