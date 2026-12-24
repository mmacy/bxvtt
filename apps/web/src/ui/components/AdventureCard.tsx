import { Slot } from 'radix-ui';
import { cloneElement, useId, useState, type ReactElement, type ReactNode } from 'react';
import { cx } from '../lib/cx';
import { Cover } from './Cover';
import { Card } from './Surfaces';
import styles from './AdventureCard.module.css';

export interface AdventureCardProps {
  /** The adventure's name, which is also the link's accessible name. */
  name: string;
  /** The party line, such as "For 3 to 6 characters of level 1". Leave it out when the adventure has none. */
  line?: string;
  /** The adventure's size, such as "A medium adventure". Leave it out when it isn't known. */
  sizeLine?: string;
  /** The author's own credit. The card shows three lines of it. Leave it out when the file has none. */
  credit?: string;
  /** The adventure's description for the players. The card shows two lines of it. */
  description?: string;
  /** The address of the cover's image. Without one, the cover is a plate with the name, the credit, the party line, and the size. */
  image?: string | null;
  /** `Badge` elements, such as `Playing` and `Added`. */
  badges?: ReactNode;
  /** The link to the adventure's page, with no children: `<Link to="/adventures/3" />` or `<a href="..." />`. */
  link: ReactElement<{ children?: ReactNode }>;
  /** The heading level of the name. Defaults to 3. */
  headingLevel?: 2 | 3 | 4;
  className?: string;
}

/**
 * One adventure on the shelf. The link covers the whole card, so put nothing in it that a person can press. It fills the
 * height of its grid cell, so the cards of a row match.
 */
export function AdventureCard({
  name,
  line,
  sizeLine,
  credit,
  description,
  image,
  badges,
  link,
  headingLevel = 3,
  className,
}: AdventureCardProps) {
  const id = useId();
  const [failed, setFailed] = useState<string | null>(null);
  const pictured = Boolean(image) && image !== failed;
  const Name = `h${headingLevel}` as const;
  const text = Boolean(description?.trim());
  const body = pictured || text || Boolean(badges);
  const describedBy = [!pictured && (line || sizeLine) ? `${id}-line` : '', body ? `${id}-body` : '']
    .filter(Boolean)
    .join(' ');
  // The link is the name alone, stretched over the card, so a screen reader doesn't read the whole card as its name.
  const linkedName = (
    <Slot.Root className={styles.link} aria-describedby={describedBy || undefined}>
      {cloneElement(link, undefined, name)}
    </Slot.Root>
  );
  return (
    <Card interactive padding="none" className={cx(styles.card, className)}>
      <Cover
        name={linkedName}
        line={line}
        sizeLine={sizeLine}
        credit={credit}
        lineId={`${id}-line`}
        image={pictured ? image : null}
        onImageError={() => setFailed(image ?? null)}
        size="band"
        headingLevel={headingLevel}
        className={styles.cover}
      />
      {body && (
        <div className={styles.body}>
          {pictured && <Name className={styles.name}>{linkedName}</Name>}
          <div id={`${id}-body`} className={styles.facts}>
            {pictured && credit && <p className={cx(styles.line, styles.credit)}>{credit}</p>}
            {pictured && line && <p className={styles.line}>{line}</p>}
            {pictured && sizeLine && <p className={styles.line}>{sizeLine}</p>}
            {text && <p className={styles.description}>{description}</p>}
            {badges && <div className={styles.badges}>{badges}</div>}
          </div>
        </div>
      )}
    </Card>
  );
}
