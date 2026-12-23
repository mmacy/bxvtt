import { useState, type ReactNode } from 'react';
import { cx } from '../lib/cx';
import { Parchment } from './Surfaces';
import styles from './Cover.module.css';

/**
 * How a cover sits: `band` across the top of a card, `md` beside a game's facts, and `lg` on a page about the
 * adventure.
 */
export type CoverSize = 'band' | 'md' | 'lg';

export interface CoverProps {
  /** The adventure's name, as text or as a link with that text. */
  name: ReactNode;
  /** The party line under the name, such as "For 3 to 6 characters of level 1". Leave it out when there is none. */
  line?: string;
  /**
   * The address of the cover's image. Without one, or when it doesn't load, the cover is a plate: a sheet of parchment
   * with the name and the party line.
   */
  image?: string | null;
  /** Called when the image doesn't load, so you can take away the name and the party line you show beside an image. */
  onImageError?: () => void;
  /** Defaults to `md`. Below 720 px of window width, `md` and `lg` become bands across their container. */
  size?: CoverSize;
  /** The heading level of the name on the plate. Defaults to `none`, for a name that isn't a heading. */
  headingLevel?: 1 | 2 | 3 | 4 | 'none';
  /** The id of the name on the plate, for `aria-labelledby`. */
  nameId?: string;
  /** The id of the party line on the plate, for `aria-describedby`. */
  lineId?: string;
  className?: string;
}

/**
 * An adventure's cover. The plate says the name and the party line, so don't repeat them beside it. An image says
 * neither, and a screen reader skips it, so show both as text beside the image.
 */
export function Cover({
  name,
  line,
  image,
  onImageError,
  size = 'md',
  headingLevel = 'none',
  nameId,
  lineId,
  className,
}: CoverProps) {
  const [failed, setFailed] = useState<string | null>(null);
  if (image && image !== failed) {
    return (
      <img
        src={image}
        alt=""
        className={cx(styles.cover, styles.image, styles[size], className)}
        onError={() => {
          setFailed(image);
          onImageError?.();
        }}
      />
    );
  }
  const Name = headingLevel === 'none' ? 'p' : (`h${headingLevel}` as const);
  return (
    <Parchment variant="plain" className={cx(styles.cover, styles.plate, styles[size], className)}>
      <Name id={nameId} className={styles.name}>
        {name}
      </Name>
      <span className={styles.rule} aria-hidden="true" />
      {line && (
        <p id={lineId} className={styles.line}>
          {line}
        </p>
      )}
    </Parchment>
  );
}
