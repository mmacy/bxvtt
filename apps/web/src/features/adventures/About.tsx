import type { InvitedAdventure } from '@bxvtt/shared/protocol';
import { useId } from 'react';
import { cx } from '@/ui';
import styles from './adventures.module.css';

const SIZES = {
  small: 'A small adventure',
  medium: 'A medium adventure',
  large: 'A large adventure',
} as const;

/** How long the adventure is, such as "A medium adventure", or `undefined` when nobody has measured it. */
export function sizeLine({ size }: Pick<InvitedAdventure, 'size'>): string | undefined {
  return size === null ? undefined : SIZES[size];
}

/** What the adventure is based on, its licence, and its version, each as the file states it. Nothing when it states none. */
export function About({
  adventure,
  className,
}: {
  adventure: Pick<InvitedAdventure, 'based_on' | 'license_notice' | 'document_version'>;
  className?: string;
}) {
  const titleId = useId();
  const facts = [
    ['Based on', adventure.based_on],
    ['Licence', adventure.license_notice],
    ['Version', adventure.document_version],
  ].filter(([, text]) => text?.trim());
  if (facts.length === 0) return null;
  return (
    <section className={cx(styles.block, className)} aria-labelledby={titleId}>
      <h2 id={titleId} className={styles.shelfTitle}>
        About
      </h2>
      <dl className={styles.about}>
        {facts.map(([label, text]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
