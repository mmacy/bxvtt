import type { MouseEventHandler, ReactNode } from 'react';
import { cx } from '../lib/cx';
import { LinkButton } from './Link';
import styles from './Literal.module.css';

export interface LiteralProps {
  /** The authored string, exactly as written, such as a flag key `priory.sluice` or a value `laid_to_rest`. */
  children: ReactNode;
  /** Makes the literal a link-styled button, such as a flag key that opens the flag's row. */
  onClick?: MouseEventHandler<HTMLButtonElement>;
  /** Hover help for the link form. */
  tooltip?: ReactNode;
  className?: string;
}

/**
 * An authored string that someone may type back, shown exactly as written: a flag key, a flag value, or an ID.
 * It keeps underscores, case, and spaces, and wraps anywhere so a long key never scrolls a narrow panel sideways.
 * With `onClick`, it is a `LinkButton` with the same look, for a cross-link inside a panel.
 */
export function Literal({ children, onClick, tooltip, className }: LiteralProps) {
  if (onClick) {
    return (
      <LinkButton tone="quiet" tooltip={tooltip} onClick={onClick} className={cx(styles.link, className)}>
        <code className={styles.literal}>{children}</code>
      </LinkButton>
    );
  }
  return <code className={cx(styles.literal, className)}>{children}</code>;
}
