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

/** The adventure's rumours on its page and the invitation. */
export function WhyGo({ hooks, className }: { hooks: string[]; className?: string }) {
  const titleId = useId();
  if (hooks.length === 0) return null;
  return (
    <section className={cx(styles.block, className)} aria-labelledby={titleId}>
      <h2 id={titleId} className={styles.shelfTitle}>
        Why go
      </h2>
      <ul className={styles.hooks}>
        {hooks.map((hook, index) => (
          <li key={index}>{hook}</li>
        ))}
      </ul>
    </section>
  );
}

/** The map and credits that a person can read before play. */
export function About({
  adventure,
  mapName,
  className,
}: {
  adventure: Pick<InvitedAdventure, 'based_on' | 'license_notice' | 'document_version'>;
  mapName?: string | null;
  className?: string;
}) {
  const titleId = useId();
  const facts = [
    ['Based on', adventure.based_on],
    ['Licence', adventure.license_notice],
    ['Version', adventure.document_version],
  ].filter(([, text]) => text?.trim());
  if (!mapName?.trim() && facts.length === 0) return null;
  return (
    <section className={cx(styles.block, className)} aria-labelledby={titleId}>
      <h2 id={titleId} className={styles.shelfTitle}>
        About
      </h2>
      <dl className={styles.about}>
        {mapName?.trim() && (
          <div className={styles.map}>
            <dt>
              Map<span aria-hidden="true"> · </span>
            </dt>
            <dd>{mapName}</dd>
          </div>
        )}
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
